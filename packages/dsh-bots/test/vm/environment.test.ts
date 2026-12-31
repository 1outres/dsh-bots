import type { BotRouteRecord } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import type { WorkspaceRecord } from "../../src/vm/host/backend/contract"
import { createIncusBackend } from "../../src/vm/host/backend/incus/backend"
import type {
  IncusClient,
  IncusInstance,
  IncusVolume,
  InstanceSpec,
  StateAction,
} from "../../src/vm/host/backend/incus/client"
import { layoutOf } from "../../src/vm/host/backend/incus/layout"
import { reconfigure } from "../../src/vm/host/backend/incus/reconfigure"
import { sizeBytesOf } from "../../src/vm/host/backend/incus/sizes"
import { type EgressReport, egressProbeScript } from "../../src/vm/host/egress-probe"
import {
  type CommandResult,
  createVmEnvironment,
  type EnvironmentDeps,
  type EnvironmentFiles,
  type EnvironmentSettings,
} from "../../src/vm/host/environment"
import { volumePlan } from "../../src/vm/host/workspace-volume"
import { incusWith } from "./support/incus"
import { VM_SETTINGS as settings } from "./support/settings"

const DAY = 24 * 3_600_000

const HOST_RG = "/opt/dsh/node_modules/@vscode/ripgrep/bin/rg"
const IMAGE_NOW = "1".repeat(64)
const IMAGE_OLD = "0".repeat(64)

function guestDigests(): Map<string, string> {
  return new Map([
    [settings.helper, settings.helperHash],
    [settings.ptcBootstrap, settings.ptcBootstrapHash],
  ])
}

function digestAnswer(
  digests: ReadonlyMap<string, string>,
  command: string | undefined,
): CommandResult | undefined {
  if (command?.startsWith("sha256sum -- ") !== true) return undefined
  const asked = [...command.matchAll(/'([^']+)'/g)].map((match) => match[1] as string)
  const lines = asked.flatMap((path) => {
    const digest = digests.get(path)
    return digest === undefined ? [] : [`${digest}  ${path}`]
  })
  const missing = asked.filter((path) => !digests.has(path))
  return {
    code: missing.length === 0 ? 0 : 1,
    stdout: lines.map((line) => `${line}\n`).join(""),
    stderr: missing.map((path) => `sha256sum: ${path}: No such file or directory\n`).join(""),
  }
}
const proxyOf = (name: string) => `/node /lib/guest-proxy.js /state/run/guest.sock ${name}`

const SPEC = { cpus: 4, memoryMiB: 6144, diskGiB: 20 }
const DIRECT_ROUTE: BotRouteRecord = {
  route: { kind: "direct" },
  releasedFrom: null,
  hold: null,
  revision: 1,
  updatedAt: 1,
}
const NO_EXITS: EnvironmentDeps["exits"] = {
  records: { exits: () => new Map(), route: () => DIRECT_ROUTE, holdBot: async () => {} },
  reserve: async () => {
    throw new Error("the test has no exits")
  },
  open: async () => {
    throw new Error("the test has no exits")
  },
  tidy: async () => {},
  state: () => ({ kind: "absent" }),
}
const target = {
  id: "1a2b3c4d",
  name: "Ada",
  toolExecution: "native" as const,
  spec: SPEC,
  route: DIRECT_ROUTE,
}
const ptcTarget = { ...target, toolExecution: "ptc" as const }
const alias = "dsh-bot-1a2b3c4d"
const volumeName = "dsh-bot-1a2b3c4d-workspace"
const dir = "/state/bots/1a2b3c4d"
const OWNED = { "user.dsh-bot.id": target.id, "user.dsh-bot.owner": "owner-a" }

const LAYOUT = layoutOf(
  {
    name: alias,
    resources: { cpus: SPEC.cpus, memoryMiB: SPEC.memoryMiB, rootDiskGiB: 16 },
    workspace: volumeName,
    attachment: { kind: "direct" },
  },
  { pool: "dsh", network: "dshbr0" },
)

type FakeInstance = IncusInstance & { config: Record<string, string> }
type FakeQuota = { limit: number | undefined; usage: number }

const MIB = 1024 ** 2
const GIB = 1024 ** 3
const STATE_BYTES = 500 * MIB
const QUOTA_KEYS = {
  cpu: "limits.cpu",
  memory: "limits.memory",
  disk: "limits.disk",
  "disk.dsh": "limits.disk.pool.dsh",
  "virtual-machines": "limits.virtual-machines",
  instances: "limits.instances",
} as const
type FakeVolume = IncusVolume & { config: Record<string, string> }

const PROJECT = {
  restricted: "true",
  "limits.memory": "56GiB",
  "user.dsh-bots.pool": "dsh",
  "user.dsh-bots.network": "dshbr0",
}

const expanded = (instance: FakeInstance): FakeInstance => ({
  ...structuredClone(instance),
  expanded_devices: structuredClone(instance.devices),
})

function fakeIncus() {
  const instances = new Map<string, FakeInstance>()
  const volumes = new Map<string, FakeVolume>()
  const log: string[] = []
  const created: InstanceSpec[] = []
  const host = {
    resources: { cpus: 8, memoryBytes: 64 * 1024 ** 3 },
    project: { ...PROJECT } as Record<string, string>,
    poolBytes: 80 * 1024 ** 3,
    image: IMAGE_NOW as string | undefined,
  }
  const bytesOf = (text: string | undefined) => (text === undefined ? 0 : must(sizeBytesOf(text)))
  const projectState = () => {
    const all = [...instances.values()]
    const disk =
      all.reduce((sum, instance) => {
        const root = instance.devices.root
        return root === undefined ? sum : sum + bytesOf(root.size) + STATE_BYTES
      }, 0) + [...volumes.values()].reduce((sum, volume) => sum + bytesOf(volume.config.size), 0)
    const usage = {
      cpu: all.reduce((sum, instance) => sum + Number(instance.config["limits.cpu"] ?? 1), 0),
      memory: all.reduce((sum, i) => sum + bytesOf(i.config["limits.memory"] ?? "1GiB"), 0),
      disk,
      "disk.dsh": disk,
      "virtual-machines": all.length,
      instances: all.length,
    }
    return Object.fromEntries(
      Object.entries(QUOTA_KEYS).map(([resource, key]) => {
        const text = host.project[key]
        const limit = text === undefined ? undefined : must(sizeBytesOf(text))
        return [resource, { limit, usage: usage[resource as keyof typeof usage] }]
      }),
    ) as Record<keyof typeof QUOTA_KEYS, FakeQuota>
  }
  const enforced = (what: string, mutate: () => void) => {
    const before = { instances: new Map(instances), volumes: new Map(volumes) }
    mutate()
    const over = Object.entries(projectState()).find(
      ([, quota]) => quota.limit !== undefined && quota.usage > quota.limit,
    )
    if (over === undefined) return
    instances.clear()
    for (const [name, instance] of before.instances) instances.set(name, instance)
    volumes.clear()
    for (const [name, volume] of before.volumes) volumes.set(name, volume)
    throw new Error(`${what}: Reached maximum aggregate value "${over[1].limit}" for "${over[0]}"`)
  }
  const usedBy = (name: string) =>
    [...instances.values()]
      .filter((instance) =>
        Object.values(instance.devices).some((device) => device.source === name),
      )
      .map((instance) => `/1.0/instances/${instance.name}`)
  const client: IncusClient = incusWith({
    server: async () => ({
      auth: "trusted",
      apiExtensions: [],
      serverVersion: "6.0.4",
      drivers: ["qemu"],
    }),
    projectConfig: async () => host.project,
    projectState: async () => projectState(),
    poolSpace: async () => host.poolBytes,
    hasNetwork: async (name) => name === "dshbr0",
    profiles: async () => [{ name: "default", devices: {} }],
    hostResources: async () => host.resources,
    async instance(name) {
      const found = instances.get(name)
      return found === undefined ? undefined : expanded(found)
    },
    async instances() {
      return [...instances.values()].map(expanded)
    },
    alias: async (name) => (name === settings.image ? host.image : undefined),
    async create(spec) {
      enforced(`create ${spec.name}`, () =>
        instances.set(spec.name, {
          name: spec.name,
          status: spec.start ? "Running" : "Stopped",
          config: {
            ...spec.config,
            ...(host.image === undefined ? {} : { "volatile.base_image": host.image }),
          },
          devices: structuredClone(spec.devices) as FakeInstance["devices"],
        }),
      )
      log.push(`create ${spec.name}`)
      created.push(spec)
    },
    async update(name, change) {
      log.push(`update ${name} ${JSON.stringify(change)}`)
      const found = instances.get(name)
      if (found === undefined) throw new Error("missing")
      enforced(`update ${name}`, () =>
        instances.set(name, {
          ...found,
          config: { ...found.config, ...change.config },
          devices: { ...found.devices, ...change.devices },
        }),
      )
    },
    async patchConfig(name, config) {
      log.push(`patch ${name} ${JSON.stringify(config)}`)
      const found = instances.get(name)
      if (found === undefined) throw new Error("missing")
      found.config = { ...found.config, ...config }
    },
    async setState(name, action: StateAction) {
      log.push(`${action} ${name}`)
      const found = instances.get(name)
      if (found === undefined) throw new Error("missing")
      instances.set(name, { ...found, status: action === "stop" ? "Stopped" : "Running" })
    },
    async destroy(name) {
      log.push(`destroy ${name}`)
      instances.delete(name)
    },
    async volume(pool, name) {
      const found = volumes.get(`${pool}/${name}`)
      return found === undefined ? undefined : { ...structuredClone(found), usedBy: usedBy(name) }
    },
    async volumes(pool) {
      return [...volumes.entries()]
        .filter(([key]) => key.startsWith(`${pool}/`))
        .map(([, volume]) => ({ ...structuredClone(volume), usedBy: usedBy(volume.name) }))
    },
    async createVolume(spec) {
      log.push(`volume create ${spec.name} ${spec.config.size}`)
      enforced(`create volume ${spec.name}`, () =>
        volumes.set(`${spec.pool}/${spec.name}`, {
          name: spec.name,
          contentType: spec.contentType,
          config: { ...spec.config },
          usedBy: [],
        }),
      )
    },
    async patchVolume(pool, name, config) {
      log.push(`volume patch ${name} ${JSON.stringify(config)}`)
      const found = volumes.get(`${pool}/${name}`)
      if (found === undefined) throw new Error("missing volume")
      if (
        config.size !== undefined &&
        instances.get(name.replace(/-workspace$/, ""))?.status === "Running"
      ) {
        throw new Error("In use")
      }
      enforced(`configure volume ${name}`, () =>
        volumes.set(`${pool}/${name}`, { ...found, config: { ...found.config, ...config } }),
      )
    },
    async deleteVolume(pool, name) {
      log.push(`volume delete ${name}`)
      volumes.delete(`${pool}/${name}`)
    },
  })
  const foreign = (
    name: string,
    config: Record<string, string> = {},
    devices: FakeInstance["devices"] = {},
  ) => instances.set(name, { name, status: "Running", config, devices })
  const foreignVolume = (name: string, config: Record<string, string>) =>
    volumes.set(`dsh/${name}`, { name, contentType: "block", config, usedBy: [] })
  return { client, instances, volumes, log, created, foreign, foreignVolume, host }
}

function fakeFiles() {
  const files = new Map<string, { content: string; mode: number }>()
  const dirs = new Map<string, number>()
  const api: EnvironmentFiles = {
    async read(path) {
      return files.get(path)?.content
    },
    async write(path, content, mode) {
      files.set(path, { content, mode })
    },
    async mkdir(path, mode) {
      dirs.set(path, mode)
    },
    async remove(path) {
      for (const key of [...files.keys()]) {
        if (key === path || key.startsWith(`${path}/`)) files.delete(key)
      }
      dirs.delete(path)
    },
  }
  return { api, files, dirs }
}

interface Harness {
  place: string
  incus: ReturnType<typeof fakeIncus>
  files: ReturnType<typeof fakeFiles>
  digests: Map<string, string>
  guest: { save: CommandResult; restore: CommandResult }
  logs: string[]
  commands: string[][]
  clock: { now: number }
  probe: number[]
  egress: { botId: string; report: EgressReport }[]
}

function setup(
  overrides: Partial<Harness> = {},
  patch: Partial<EnvironmentDeps> = {},
  change: Partial<EnvironmentSettings> = {},
) {
  const h: Harness = {
    place: "incus SERVER dsh-bots",
    incus: fakeIncus(),
    files: fakeFiles(),
    digests: guestDigests(),
    guest: {
      save: { code: 0, stdout: "", stderr: "" },
      restore: { code: 0, stdout: "", stderr: "" },
    },
    logs: [],
    commands: [],
    clock: { now: 0 },
    probe: [],
    egress: [],
    ...overrides,
  }
  const environment = createVmEnvironment(
    { ...settings, ...change },
    {
      backend: async () => incusBackend(h.incus.client, "dsh-bots"),
      place: async () => h.place,
      image: { ready: async () => {} },
      exits: NO_EXITS,
      egress: (botId, report) => h.egress.push({ botId, report }),
      files: h.files.api,
      hostRipgrep: async () => HOST_RG,
      async run(file, args): Promise<CommandResult> {
        h.commands.push([file, ...args])
        if (file === "ssh-keygen" && args[0] === "-y") {
          const path = args[2] as string
          return { code: 0, stdout: `ssh-ed25519 PUB${path.length}\n`, stderr: "" }
        }
        if (file === "ssh-keygen") {
          const path = args[args.indexOf("-f") + 1] as string
          await h.files.api.write(path, `PRIVATE ${path}`, 0o600)
          await h.files.api.write(
            `${path}.pub`,
            `ssh-ed25519 PUB${path.length} ${args[6]}\n`,
            0o644,
          )
          return { code: 0, stdout: "", stderr: "" }
        }
        const command = args.at(-1)
        const digest = digestAnswer(h.digests, command)
        if (digest !== undefined) return digest
        if (command?.includes("-cpf") === true) return h.guest.save
        if (command?.includes("-xpf") === true) return h.guest.restore
        const code = h.probe.shift() ?? 0
        return { code, stdout: "", stderr: code === 255 ? "Connection refused" : "" }
      },
      async sleep(ms) {
        h.clock.now += ms
      },
      now: () => h.clock.now,
      log: (message) => h.logs.push(message),
      ...patch,
    },
  )
  return { h, environment }
}

const incusBackend = (incus: IncusClient, project: string) =>
  createIncusBackend({ incus, project, origin: "custom", uploadTimeoutMs: 60_000 })

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing in the fake")
  return value
}

const sshCommands = (h: Harness) => h.commands.filter((command) => command[0] === "ssh")

describe("incus-vm environment", () => {
  it("declares its id, workspace and the services bot-core must isolate", () => {
    const { environment } = setup()
    expect(environment.id).toBe("incus-vm")
    expect(environment.workspace).toBe("/home/bot/workspace")
    expect(environment.isolate).toEqual([
      "ssh",
      "guestTcp",
      "fs",
      "subprocess",
      "shell",
      "sandboxPolicy",
    ])
    expect(environment.toolExecutions).toEqual(["native", "ptc"])
  })

  it("refuses prefixes that cannot name an instance or an ssh host, and a root disk that is no size", () => {
    expect(() => setup({}, {}, { instancePrefix: "1bot-" })).toThrow("instancePrefix")
    expect(() => setup({}, {}, { hostAliasPrefix: "-x" })).toThrow("hostAliasPrefix")
    expect(() => setup({}, {}, { owner: "" })).toThrow("owner")
    expect(() => setup({}, {}, { rootDiskGiB: 0 })).toThrow("rootDiskGiB")
    for (const workspace of ["relative", "/", "/a/../b", "/a/", "/a//b"]) {
      expect(() => setup({}, {}, { workspace })).toThrow("canonical")
    }
  })

  it("returns the execution rows for a bot, all in the VM workspace", () => {
    const { environment } = setup()
    expect(environment.rows(target)).toEqual([
      {
        id: "env-ssh",
        name: "@loutres/dsh-bots/vm/ssh",
        config: {
          botId: target.id,
          host: alias,
          configFile: "/state/ssh/1a2b3c4d.conf",
          launch: { kind: "node-script", node: "/usr/bin/node" },
          helper: "/opt/helper.js",
          helperHash: "a".repeat(64),
          workspace: "/home/bot/workspace",
          requestTimeoutMs: 30_000,
        },
      },
      {
        id: "env-sandbox-policy",
        name: "@loutres/dsh-bots/vm/full-access-policy",
        config: { workspaceRoot: "/home/bot/workspace" },
      },
      { id: "env-guest-tcp", name: "@loutres/dsh-bots/vm/guest-tcp" },
      { id: "env-fs", name: "@loutres/dsh-bots/vm/fs" },
      { id: "env-subprocess", name: "@loutres/dsh-bots/vm/subprocess" },
      {
        id: "env-shell",
        name: "@deepseek-ai/dsh-bash-local",
        config: { cwd: "/home/bot/workspace" },
      },
    ])
  })

  it("adds the verified PTC bootstrap and the program runtime to a PTC bot's rows only", () => {
    const { environment } = setup()
    const native = environment.rows(target)
    const rows = environment.rows(ptcTarget)
    expect(rows.map((row) => row.id)).toEqual([
      ...native.map((row) => row.id),
      "env-sandbox",
      "env-ptc-runtime",
      "env-program-images",
    ])
    expect(rows[0]?.config).toEqual({
      ...(native[0]?.config as object),
      launch: {
        kind: "node-script",
        node: "/usr/bin/node",
        bootstrapPath: "/opt/ptc/process.js",
        bootstrapHash: "b".repeat(64),
      },
    })
    expect(rows.slice(1, native.length)).toEqual(native.slice(1))
    expect(rows.slice(native.length)).toEqual([
      { id: "env-sandbox", name: "@loutres/dsh-bots/vm/sandbox" },
      {
        id: "env-ptc-runtime",
        name: "@loutres/dsh-bots/vm/ptc-runtime",
        config: {
          launch: {
            kind: "node-script",
            executable: "/usr/bin/node",
            bootstrapPath: "/opt/ptc/process.js",
          },
          timeoutMs: 600_000,
          maxTimeoutMs: 3_600_000,
        },
      },
      {
        id: "env-program-images",
        name: "@loutres/dsh-bots/vm/program-images",
        config: { directory: "/home/bot/.cache/dsh-bots/program-images" },
      },
    ])
  })

  it("checks the SSH helper of every VM, and the PTC bootstrap of a PTC bot's, before measuring its egress", async () => {
    const { h, environment } = setup()
    await environment.ensure(ptcTarget)
    const remote = sshCommands(h).map((command) => command.at(-1))
    expect(remote).toContain("sha256sum -- '/opt/helper.js' '/opt/ptc/process.js'")
    expect(remote.at(-1)).toBe(egressProbeScript())
    h.commands.length = 0
    await environment.ensure(target)
    expect(sshCommands(h).map((command) => command.at(-1))).toContain(
      "sha256sum -- '/opt/helper.js'",
    )
  })

  it("refuses a VM it just created from an image without the files this version needs", async () => {
    for (const [path, digest] of [
      ["/opt/ptc/process.js", undefined],
      ["/opt/ptc/process.js", "c".repeat(64)],
      ["/opt/helper.js", "d".repeat(64)],
    ] as const) {
      const { h, environment } = setup()
      if (digest === undefined) h.digests.delete(path)
      else h.digests.set(path, digest)
      const failure = await environment.ensure(ptcTarget).catch((error: Error) => error)
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toContain(
        `the bot VM (${alias}) was just created from the base image dsh-bot-base, but ${path}`,
      )
      expect((failure as Error).message).toContain("infra/release.env")
      expect(h.egress).toEqual([])
      expect(h.incus.log.filter((line) => line.startsWith("destroy"))).toEqual([])
    }
  })

  it("creates the workspace volume, then the VM written whole into its own config, then waits for SSH", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)

    expect(h.incus.log).toEqual([
      `volume create ${volumeName} 20GiB`,
      `create ${alias}`,
      `start ${alias}`,
    ])
    expect(h.incus.volumes.get(`dsh/${volumeName}`)).toMatchObject({
      contentType: "block",
      config: { size: "20GiB", ...OWNED },
    })
    const spec = h.incus.created[0] as InstanceSpec
    expect(spec.image).toBe("dsh-bot-base")
    expect(spec.profiles).toEqual([])
    expect(spec.start).toBe(false)
    expect(spec.config).toMatchObject({
      "limits.cpu": "4",
      "limits.memory": "6144MiB",
      "boot.autostart": "true",
      "security.guestapi": "false",
      "security.secureboot": "false",
      ...OWNED,
    })
    expect(spec.config).not.toHaveProperty("raw.idmap")
    expect(spec.devices).toEqual({
      root: { type: "disk", path: "/", pool: "dsh", size: "16GiB" },
      eth0: {
        type: "nic",
        name: "eth0",
        network: "dshbr0",
        "security.port_isolation": "true",
        "security.mac_filtering": "true",
        "security.ipv4_filtering": "true",
      },
      workspace: { type: "disk", pool: "dsh", source: volumeName },
    })

    const userData = spec.config["cloud-init.user-data"] as string
    const document = JSON.parse(userData.slice("#cloud-config\n".length))
    expect(document.users[0].ssh_authorized_keys).toEqual([
      `ssh-ed25519 PUB${`${dir}/id_ed25519`.length} ${alias}`,
    ])
    expect(document.ssh_keys.ed25519_private).toBe(`PRIVATE ${dir}/ssh_host_ed25519_key`)
    expect(document.mounts[0].slice(0, 3)).toEqual([
      "/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_incus_workspace",
      "/home/bot/workspace",
      "ext4",
    ])
    expect(document.fs_setup).toBeUndefined()

    const conf = h.files.files.get("/state/ssh/1a2b3c4d.conf")
    expect(conf?.mode).toBe(0o600)
    for (const line of [
      `Host ${alias}`,
      `ProxyCommand ${proxyOf(alias)}`,
      "ProxyUseFdpass no",
      `IdentityFile ${dir}/id_ed25519`,
      `UserKnownHostsFile ${dir}/known_hosts`,
      `HostKeyAlias ${alias}`,
      "User bot",
    ]) {
      expect(conf?.content).toContain(`${line}\n`)
    }
    expect(sshCommands(h)[0]).toEqual([
      "ssh",
      "-F",
      "/state/ssh/1a2b3c4d.conf",
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ConnectTimeout=10",
      alias,
      "test -e /var/lib/cloud/instance/boot-finished && mountpoint -q '/home/bot/workspace' && test -w '/home/bot/workspace'",
    ])
    expect(sshCommands(h)).toHaveLength(5)
    expect(sshCommands(h)[2]?.at(-1)).toBe("sha256sum -- '/opt/helper.js'")
    expect(sshCommands(h)[4]?.at(-1)).toBe(egressProbeScript())
    expect(sshCommands(h)[1]?.slice(-2)).toEqual([
      alias,
      "cd '/home/bot/workspace' && '/usr/bin/node' --disable-sigusr1 '/opt/helper.js' </dev/null >/dev/null 2>&1; exit 0",
    ])
  })

  it("stops before anything when the project cannot hold bot VMs, saying what to fix", async () => {
    const { h, environment } = setup()
    h.incus.host.project = { restricted: "true" }
    await expect(environment.ensure(target)).rejects.toThrow(
      'the Incus project "dsh-bots" cannot hold bot VMs: the project "dsh-bots" names no storage pool (user.dsh-bots.pool) (incus project set dsh-bots user.dsh-bots.pool=<pool>); ',
    )
    const local = setup({}, { backend: async () => incusBackend(fakeIncus().client, "default") })
    await expect(local.environment.ensure(target)).rejects.toThrow(
      'never use the Incus project "default"',
    )
    expect([...h.incus.log, ...local.h.incus.log]).toEqual([])
    expect(h.files.files.size).toBe(0)
  })

  it("measures from inside the VM what it reaches that it must not, and only reports it", async () => {
    const outputs: Record<string, CommandResult> = {
      open: {
        code: 0,
        stdout: "gateway 10.20.0.1\nopen 10.20.0.1:22\nopen 10.0.0.1:22\n",
        stderr: "",
      },
      failed: { code: 255, stdout: "", stderr: "Connection closed" },
    }
    for (const [name, output] of Object.entries(outputs)) {
      const { h, environment } = setup(
        {},
        {
          async run(file, args) {
            if (file === "ssh-keygen") {
              const path = args[args.indexOf("-f") + 1] as string
              await h.files.api.write(path, "PRIVATE", 0o600)
              await h.files.api.write(`${path}.pub`, "ssh-ed25519 K", 0o600)
              return { code: 0, stdout: "", stderr: "" }
            }
            if (args.at(-1) === egressProbeScript()) return output
            return digestAnswer(guestDigests(), args.at(-1)) ?? { code: 0, stdout: "", stderr: "" }
          },
        },
      )
      await environment.ensure(target)
      expect(h.egress.map((entry) => [entry.botId, entry.report.state])).toEqual([
        [target.id, name === "open" ? "open" : "unmeasured"],
      ])
      if (name === "open") {
        expect(h.egress[0]?.report).toMatchObject({
          gateway: "10.20.0.1",
          reached: ["10.0.0.1:22", "10.20.0.1:22"],
        })
      }
    }
  })

  it("warms the helper up with a generous deadline and never fails ensure on it", async () => {
    const timeouts: (number | undefined)[] = []
    const logs: string[] = []
    let calls = 0
    const files = fakeFiles()
    for (const key of ["id_ed25519", "ssh_host_ed25519_key"]) {
      await files.api.write(`${dir}/${key}`, "PRIVATE", 0o600)
    }
    const prepared = setup(
      { files },
      {
        async run(file, _args, options) {
          if (file === "ssh-keygen") return { code: 0, stdout: "ssh-ed25519 K", stderr: "" }
          calls++
          timeouts.push(options?.timeoutMs)
          if (calls === 2) return { code: 255, stdout: "", stderr: "timed out" }
          return digestAnswer(guestDigests(), _args.at(-1)) ?? { code: 0, stdout: "", stderr: "" }
        },
        log: (message) => logs.push(message),
      },
    )
    await prepared.environment.ensure(target)
    expect(timeouts).toEqual([30_000, 120_000, 30_000, 30_000, 30_000])
    expect(
      logs.some((line) => line.includes("warming up the SSH helper") && line.includes("timed out")),
    ).toBe(true)
  })

  it("reports its steps: queued for a slot, creating, booting, then connecting", async () => {
    const { environment } = setup()
    const steps: string[] = []
    await environment.ensure(target, { progress: (phase) => steps.push(phase) })
    expect(steps).toEqual(["queued", "creating", "booting", "connecting"])
  })

  it("waits for the base image before creating a VM, reporting it while an import runs, and only then", async () => {
    const gate: string[] = []
    const { h, environment } = setup(
      {},
      {
        image: {
          async ready(_signal, importing) {
            gate.push("ready")
            importing()
          },
        },
      },
    )
    const steps: string[] = []
    await environment.ensure(target, { progress: (phase) => steps.push(phase) })
    expect(steps).toEqual(["image", "creating", "booting", "connecting"])
    await h.incus.client.setState(alias, "stop")
    await environment.ensure(target)
    expect(gate).toEqual(["ready"])
  })

  it("does not create a VM when the base image cannot be made ready", async () => {
    const { h, environment } = setup(
      {},
      { image: { ready: () => Promise.reject(new Error("the base image is not ready")) } },
    )
    await expect(environment.ensure(target)).rejects.toThrow("the base image is not ready")
    expect(await h.incus.client.instance(alias)).toBeUndefined()
  })

  it("skips creating and booting for a VM that runs, and boots a stopped one", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    const steps: string[] = []
    await environment.ensure(target, { progress: (phase) => steps.push(phase) })
    expect(steps).toEqual(["connecting"])
    await h.incus.client.setState(alias, "stop")
    steps.length = 0
    await environment.ensure(target, { progress: (phase) => steps.push(phase) })
    expect(steps).toEqual(["queued", "booting", "connecting"])
  })

  it("keeps the files of a re-created VM: the volume stays and is attached again", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await h.incus.client.destroy(alias)
    await environment.ensure(target)
    expect(h.incus.log.filter((line) => line.startsWith("volume create"))).toHaveLength(1)
    expect(h.incus.log.filter((line) => line.startsWith("create"))).toHaveLength(2)
    expect(h.incus.instances.get(alias)?.devices.workspace).toEqual({
      type: "disk",
      pool: "dsh",
      source: volumeName,
    })
  })

  it("derives a lost public key again and never replaces a private key the VM holds", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await h.files.api.remove(`${dir}/id_ed25519.pub`)
    await environment.ensure(target)
    expect(h.files.files.get(`${dir}/id_ed25519.pub`)?.content).toContain("ssh-ed25519")
    await h.files.api.remove(`${dir}/id_ed25519`)
    await h.files.api.remove(`${dir}/id_ed25519.pub`)
    await expect(environment.ensure(target)).rejects.toThrow("is missing while its VM exists")
  })

  it("creates at most maxConcurrentProvisions VMs at once", async () => {
    let running = 0
    let most = 0
    const { h, environment: limited } = setup()
    const create = h.incus.client.create
    h.incus.client.create = async (spec, signal) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running--
      return create(spec, signal)
    }
    await Promise.all(
      ["b0000001", "b0000002", "b0000003", "b0000004"].map((id) =>
        limited.ensure({ id, name: id, toolExecution: "native", spec: SPEC, route: DIRECT_ROUTE }),
      ),
    )
    expect(most).toBe(2)
  })

  it("serializes concurrent ensures of one bot", async () => {
    const { h, environment } = setup()
    await Promise.all([environment.ensure(target), environment.ensure(target)])
    expect(h.incus.log.filter((line) => line.startsWith("create"))).toHaveLength(1)
  })

  it("waits until SSH answers and the workspace is the mounted, writable volume, then gives up", async () => {
    const { h, environment } = setup({ probe: [255, 32, 255] })
    await environment.ensure(target)
    expect(h.clock.now).toBe(3_000)
    const slow = setup({ probe: Array(50).fill(255) })
    await expect(slow.environment.ensure(target)).rejects.toThrow(
      `the bot VM (${alias}) is not ready within 10000 ms: it did not answer over SSH: Connection refused`,
    )
    const unmounted = setup({ probe: Array(50).fill(1) })
    await expect(unmounted.environment.ensure(target)).rejects.toThrow(
      "cloud-init has not finished, or /home/bot/workspace is not the mounted workspace volume bot can write (exit 1)",
    )
  })

  it("does not adopt an instance or a volume it did not create, or an instance missing its state", async () => {
    const foreign = setup()
    foreign.h.incus.foreign(alias)
    await expect(foreign.environment.ensure(target)).rejects.toThrow(
      "was not created by this installation",
    )
    const otherOwner = setup()
    otherOwner.h.incus.foreign(alias, { "user.dsh-bot.id": target.id, "user.dsh-bot.owner": "b" })
    await expect(otherOwner.environment.ensure(target)).rejects.toThrow("owner differs")
    expect(otherOwner.h.incus.log).toEqual([])

    const volume = setup()
    volume.h.incus.foreignVolume(volumeName, {
      size: "20GiB",
      "user.dsh-bot.id": target.id,
      "user.dsh-bot.owner": "b",
    })
    await expect(volume.environment.ensure(target)).rejects.toThrow(
      `the workspace volume "${volumeName}" exists but was not created by this installation`,
    )
    expect(volume.h.incus.log).toEqual([])

    const stateless = setup()
    await stateless.environment.ensure(target)
    await stateless.h.files.api.remove(`${dir}/state.json`)
    await expect(stateless.environment.ensure(target)).rejects.toThrow("its state under")
  })

  it("refuses bot ids that cannot name an instance", async () => {
    const { environment } = setup()
    await expect(environment.ensure({ ...target, id: "../x" })).rejects.toThrow("cannot name")
    await expect(environment.remove("a b")).rejects.toThrow("cannot name")
  })

  it("removes its VM, keys and managed ssh config at once, and marks the workspace volume for later deletion", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    h.clock.now = 5_000
    await environment.remove(target.id)
    expect(h.incus.instances.size).toBe(0)
    expect([...h.files.files.keys()]).toEqual([])
    expect(h.incus.volumes.get(`dsh/${volumeName}`)?.config["user.dsh-bot.orphaned"]).toBe(
      new Date(5_000).toISOString(),
    )
    await environment.remove(target.id)
  })

  it("leaves a foreign instance, a foreign volume and an unmanaged ssh config alone on remove", async () => {
    const { h, environment } = setup()
    h.incus.foreign(alias, { "user.dsh-bot.id": target.id, "user.dsh-bot.owner": "b" })
    h.incus.foreignVolume(volumeName, {
      size: "1GiB",
      "user.dsh-bot.id": target.id,
      "user.dsh-bot.owner": "b",
    })
    await h.files.api.write("/state/ssh/1a2b3c4d.conf", "Host mine\n", 0o600)
    await environment.remove(target.id)
    expect(h.incus.instances.has(alias)).toBe(true)
    expect(h.incus.volumes.get(`dsh/${volumeName}`)?.config).not.toHaveProperty(
      "user.dsh-bot.orphaned",
    )
    expect(h.files.files.has("/state/ssh/1a2b3c4d.conf")).toBe(true)
  })

  it("links DSH's ripgrep path to the VM's ripgrep after the VM is ready", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    const link = sshCommands(h)[3]
    expect(link?.at(-2)).toBe(alias)
    expect(link?.at(-1)).toBe(
      [
        "test -x '/usr/bin/rg' || { echo \"/usr/bin/rg is missing in the VM\" >&2; exit 3; }",
        `[ "$(readlink -- '${HOST_RG}')" = '/usr/bin/rg' ] && exit 0`,
        `sudo -n install -d -m 0755 -- "$(dirname -- '${HOST_RG}')" && sudo -n ln -sfn -- '/usr/bin/rg' '${HOST_RG}'`,
      ].join("; "),
    )
  })

  it("fails ensure when the ripgrep link cannot be made", async () => {
    const { h, environment } = setup()
    h.probe = [0, 0, 1]
    await expect(environment.ensure(target)).rejects.toThrow(
      `cannot link DSH's ripgrep ${HOST_RG} to /usr/bin/rg in ${alias} (exit 1)`,
    )
  })

  it("opens sshd -i only in a running VM it created for a bot", async () => {
    const { h, environment } = setup()
    const execs: string[] = []
    h.incus.client.exec = async (name, request) => {
      execs.push(`${name} ${request.command.join(" ")} ${request.user}`)
      return {} as never
    }
    await environment.ensure(target)
    await environment.openGuest(alias)
    expect(execs).toEqual([`${alias} /usr/sbin/sshd -i 0`])
    h.incus.foreign("dsh-bot-feed0001", {
      "user.dsh-bot.id": "feed0001",
      "user.dsh-bot.owner": "b",
    })
    await expect(environment.openGuest("dsh-bot-feed0001")).rejects.toThrow(
      "not a bot VM of this installation",
    )
    await expect(environment.openGuest("other-vm")).rejects.toThrow("not a bot VM")
    await expect(environment.openGuest("x; rm")).rejects.toThrow("not a bot VM name")
    await h.incus.client.setState(alias, "stop")
    await expect(environment.openGuest(alias)).rejects.toThrow("is Stopped")
  })

  it("asks bot-core to ensure again a healthy bot whose VM stopped, not one whose ensure fails", async () => {
    const { h, environment } = setup()
    const changes: string[] = []
    environment.onChange((botId) => changes.push(botId))
    await environment.ensure(target)
    await environment.poll()
    expect(changes).toEqual([])
    await h.incus.client.setState(alias, "stop")
    await environment.poll()
    expect(changes).toEqual([target.id])

    const failing = setup({ probe: Array(50).fill(255) })
    const none: string[] = []
    failing.environment.onChange((botId) => none.push(botId))
    await expect(failing.environment.ensure(target)).rejects.toThrow()
    await failing.h.incus.client.setState(alias, "stop")
    await failing.environment.poll()
    expect(none).toEqual([])
  })

  it("stops and marks VMs and volumes of deleted bots, deletes them after the grace period", async () => {
    const { h, environment } = setup()
    const old = {
      id: "deadbeef",
      name: "Old",
      toolExecution: "native" as const,
      spec: SPEC,
      route: DIRECT_ROUTE,
    }
    const listed = {
      id: "cafe0001",
      name: "Kept",
      toolExecution: "native" as const,
      spec: SPEC,
      route: DIRECT_ROUTE,
    }
    await environment.ensure(old)
    await environment.ensure(listed)
    h.incus.foreign("dsh-bot-feed0001", {
      "user.dsh-bot.id": "feed0001",
      "user.dsh-bot.owner": "b",
    })
    h.incus.foreignVolume("dsh-bot-feed0001-workspace", {
      size: "1GiB",
      "user.dsh-bot.id": "feed0001",
      "user.dsh-bot.owner": "b",
    })

    const fresh = setup({ incus: h.incus, files: h.files, clock: h.clock })
    h.clock.now = 1_000
    expect(await fresh.environment.reconcile([listed.id])).toEqual({
      marked: [old.id],
      removed: [],
    })
    expect(h.incus.instances.get("dsh-bot-deadbeef")).toMatchObject({
      status: "Stopped",
      config: { "user.dsh-bot.orphaned": new Date(1_000).toISOString() },
    })
    expect(
      h.incus.volumes.get("dsh/dsh-bot-deadbeef-workspace")?.config["user.dsh-bot.orphaned"],
    ).toBe(new Date(1_000).toISOString())
    h.clock.now = 1_000 + 7 * DAY
    expect(await fresh.environment.reconcile([listed.id])).toEqual({
      marked: [],
      removed: [old.id],
    })
    expect(h.incus.instances.has("dsh-bot-deadbeef")).toBe(false)
    expect(h.incus.volumes.has("dsh/dsh-bot-deadbeef-workspace")).toBe(false)
    expect(h.files.dirs.has("/state/bots/deadbeef")).toBe(false)
    expect(h.incus.instances.has("dsh-bot-cafe0001")).toBe(true)
    expect(h.incus.instances.has("dsh-bot-feed0001")).toBe(true)
    expect(h.incus.volumes.has("dsh/dsh-bot-feed0001-workspace")).toBe(true)
  })

  it("deletes a removed bot's volume after the grace period, never one still attached", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await environment.remove(target.id)
    h.clock.now = 7 * DAY - 1
    expect(await environment.reconcile([])).toEqual({ marked: [], removed: [] })
    h.clock.now = 7 * DAY
    expect(await environment.reconcile([])).toEqual({ marked: [], removed: [target.id] })
    expect(h.incus.volumes.size).toBe(0)

    const attached = setup()
    await attached.environment.ensure(target)
    must(attached.h.incus.volumes.get(`dsh/${volumeName}`)).config["user.dsh-bot.orphaned"] =
      new Date(0).toISOString()
    const later = setup({
      incus: attached.h.incus,
      files: attached.h.files,
      clock: { now: 30 * DAY },
    })
    must(attached.h.incus.instances.get(alias)).config["user.dsh-bot.orphaned"] = new Date(
      29 * DAY,
    ).toISOString()
    await later.environment.reconcile([])
    expect(attached.h.incus.volumes.has(`dsh/${volumeName}`)).toBe(true)
  })

  it("clears the orphan marks of a bot that turns out to exist", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await environment.remove(target.id)
    await environment.ensure(target)
    expect(h.incus.volumes.get(`dsh/${volumeName}`)?.config["user.dsh-bot.orphaned"]).toBe("")
    must(h.incus.instances.get(alias)).config["user.dsh-bot.orphaned"] = new Date(0).toISOString()
    await environment.reconcile([target.id])
    expect(h.incus.instances.get(alias)?.config["user.dsh-bot.orphaned"]).toBe("")
  })
})

describe("incus-vm environment: the bot's spec", () => {
  it("stops a running VM whose CPUs or memory differ, changes it and starts it again", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    h.incus.log.length = 0
    await environment.ensure({ ...target, spec: { ...SPEC, cpus: 6 } })
    expect(h.incus.log).toEqual([
      `stop ${alias}`,
      `update ${alias} ${JSON.stringify({ config: { "limits.cpu": "6" } })}`,
      `start ${alias}`,
    ])
  })

  it("grows the workspace volume only while the VM is stopped, and keeps one larger than the spec", async () => {
    const logs: string[] = []
    const { h, environment } = setup({}, { log: (line) => logs.push(line) })
    await environment.ensure(target)
    h.incus.log.length = 0
    await environment.ensure({ ...target, spec: { ...SPEC, diskGiB: 30 } })
    expect(h.incus.log).toEqual([
      `stop ${alias}`,
      `volume patch ${volumeName} ${JSON.stringify({ size: "30GiB" })}`,
      `start ${alias}`,
    ])
    h.incus.log.length = 0
    await environment.ensure({ ...target, spec: { ...SPEC, diskGiB: 20 } })
    expect(h.incus.log).toEqual([])
    expect(logs).toContain(
      `${volumeName} is 30GiB, larger than the spec's 20GiB; keeping it (a disk does not shrink)`,
    )
    expect(await environment.inspect(target.id)).toEqual({ ...SPEC, diskGiB: 30 })
  })

  it("rewrites memory written another way without a restart", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    must(h.incus.instances.get(alias)).config["limits.memory"] = "6GiB"
    h.incus.log.length = 0
    await environment.ensure(target)
    expect(h.incus.log).toEqual([
      `update ${alias} ${JSON.stringify({ config: { "limits.memory": "6144MiB" } })}`,
    ])
  })

  it("writes the layout into a VM that lacks part of it, restarting it", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    const instance = must(h.incus.instances.get(alias))
    const { eth0: _, ...devices } = instance.devices
    h.incus.instances.set(alias, { ...instance, devices })
    h.incus.log.length = 0
    await environment.ensure(target)
    expect(h.incus.log[0]).toBe(`stop ${alias}`)
    expect(h.incus.instances.get(alias)?.devices.eth0).toEqual(LAYOUT.devices.eth0)
  })

  it("starts a VM it stopped again when Incus refuses the change, and fails the ensure", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    h.incus.client.update = async () => {
      throw new Error("refused")
    }
    h.incus.log.length = 0
    await expect(environment.ensure({ ...target, spec: { ...SPEC, cpus: 6 } })).rejects.toThrow(
      "refused",
    )
    expect(h.incus.log).toEqual([`stop ${alias}`, `start ${alias}`])
  })

  it("inspects what a bot's VM and volume run with, and nothing for a bot without one", async () => {
    const { environment } = setup()
    expect(await environment.inspect(target.id)).toBeUndefined()
    await environment.ensure(target)
    expect(await environment.inspect(target.id)).toEqual(SPEC)
  })

  const LIMITED = {
    ...PROJECT,
    "limits.cpu": "6",
    "limits.memory": "16GiB",
    "limits.disk": "60GiB",
    "limits.disk.pool.dsh": "60GiB",
    "limits.virtual-machines": "3",
  }
  const OTHER = {
    id: "cafe0001",
    name: "Other",
    toolExecution: "native" as const,
    spec: { cpus: 2, memoryMiB: 4096, diskGiB: 10 },
    route: DIRECT_ROUTE,
  }
  const ranges = (cpus: number, memoryMiB: number, diskGiB: [number, number]) => ({
    status: "ready",
    capacity: {
      cpus: { min: 1, max: cpus, step: 1 },
      memoryMiB: { min: 1024, max: memoryMiB, step: 512 },
      diskGiB: { min: diskGiB[0], max: diskGiB[1], step: 1, growOnly: true },
    },
  })

  function crowded() {
    const harness = setup()
    harness.h.incus.host.project = { ...LIMITED }
    harness.h.incus.foreign(
      "someone-else",
      { "limits.cpu": "1", "limits.memory": "2GiB" },
      { root: { type: "disk", path: "/", pool: "dsh", size: "8GiB" } },
    )
    harness.h.incus.foreignVolume("their-data", { size: "5GiB" })
    return harness
  }

  it("gives a new bot what the project's limits leave after every instance and volume in it", async () => {
    const { h, environment } = crowded()
    await environment.ensure(OTHER)
    const used = (16 + 10 + 8 + 5) * GIB + 2 * STATE_BYTES
    const disk = Math.floor((60 * GIB - used - STATE_BYTES) / GIB) - 16
    expect(disk).toBe(3)
    expect(await environment.capacity(target.id)).toEqual(ranges(6 - 2 - 1, 10240, [1, disk]))
    h.incus.host.resources = { cpus: 2, memoryBytes: 8 * GIB }
    expect(await environment.capacity(target.id)).toEqual(ranges(2, 6144, [1, disk]))
  })

  it("creates a bot at the very top of its range, and Incus refuses one above it", async () => {
    const { h, environment } = crowded()
    await environment.ensure(OTHER)
    await expect(
      environment.ensure({ ...target, spec: { cpus: 3, memoryMiB: 10240, diskGiB: 4 } }),
    ).rejects.toThrow("Reached maximum aggregate value")
    h.incus.volumes.delete(`dsh/${volumeName}`)
    await environment.ensure({ ...target, spec: { cpus: 3, memoryMiB: 10240, diskGiB: 3 } })
    expect(await environment.inspect(target.id)).toEqual({ cpus: 3, memoryMiB: 10240, diskGiB: 3 })
  })

  it("adds a bot's own VM and workspace back to what it may change to", async () => {
    const { environment } = crowded()
    await environment.ensure(OTHER)
    await environment.ensure({ ...target, spec: { cpus: 2, memoryMiB: 4096, diskGiB: 2 } })
    expect(await environment.capacity(target.id)).toEqual(ranges(3, 10240, [2, 3]))
    expect(await environment.capacity(OTHER.id)).toEqual(ranges(3, 10240, [10, 11]))
  })

  it("refuses a new bot's VM once the project holds as many VMs as it allows", async () => {
    const { h, environment } = crowded()
    h.incus.host.project = { ...LIMITED, "limits.cpu": "8", "limits.virtual-machines": "2" }
    await environment.ensure(OTHER)
    expect(await environment.capacity(target.id)).toEqual({
      status: "full",
      reason:
        'the Incus project "dsh-bots" already has 2 VMs, as many as its limits.virtual-machines allows',
    })
    expect(await environment.capacity(OTHER.id)).toMatchObject({ status: "ready" })
    h.incus.host.project = { ...LIMITED, "limits.virtual-machines": "3", "limits.instances": "2" }
    expect(await environment.capacity(target.id)).toMatchObject({
      status: "full",
      reason: expect.stringContaining("2 instances, as many as its limits.instances allows"),
    })
  })

  it("never offers a workspace disk below the bot's volume, nor a ceiling below it", async () => {
    const { h, environment } = setup()
    h.incus.host.project = { ...PROJECT, "limits.disk.pool.dsh": "60GiB" }
    await environment.ensure({ ...target, spec: { ...SPEC, diskGiB: 30 } })
    const range = (min: number, max: number) => ({ min, max, step: 1, growOnly: true })
    const diskOf = async () => {
      const allowance = await environment.capacity(target.id)
      if (allowance.status !== "ready") throw new Error(allowance.reason)
      return allowance.capacity.diskGiB
    }
    expect(await diskOf()).toEqual(range(30, 60 - 16 - 1))
    must(h.incus.volumes.get(`dsh/${volumeName}`)).config.size = "50GiB"
    expect(await diskOf()).toEqual(range(50, 50))
    await environment.ensure({ ...target, spec: { ...SPEC, diskGiB: 30 } })
    expect(await environment.inspect(target.id)).toEqual({ ...SPEC, diskGiB: 50 })
  })
})

describe("reconfigure", () => {
  const instance = (patch: Partial<IncusInstance> = {}): IncusInstance => ({
    name: alias,
    status: "Running",
    config: { ...LAYOUT.config },
    devices: structuredClone(LAYOUT.devices) as IncusInstance["devices"],
    ...patch,
  })

  it("changes nothing for an instance that has the layout", () => {
    expect(reconfigure(instance(), LAYOUT)).toEqual({ restarts: false, change: undefined })
  })

  it("restarts for a device or a value that differs, not for one written differently", () => {
    expect(
      reconfigure(instance({ config: { ...LAYOUT.config, "limits.cpu": "2" } }), LAYOUT).restarts,
    ).toBe(true)
    expect(
      reconfigure(instance({ config: { ...LAYOUT.config, "limits.memory": "6GiB" } }), LAYOUT),
    ).toEqual({
      restarts: false,
      change: { config: { "limits.memory": "6144MiB" } },
    })
  })

  it("refuses to shrink the root disk", () => {
    const larger = instance()
    const devices = { ...larger.devices, root: { ...larger.devices.root, size: "32GiB" } }
    expect(() => reconfigure({ ...larger, devices } as IncusInstance, LAYOUT)).toThrow(
      "cannot shrink to 16GiB",
    )
  })
})

describe("workspace volume plan", () => {
  const volume = (size: string): WorkspaceRecord => ({
    name: volumeName,
    botId: target.id,
    owner: "owner-a",
    orphanedSince: undefined,
    block: true,
    sizeBytes: sizeBytesOf(size),
    sizeText: size,
    attached: false,
  })
  it("creates, keeps, grows and never shrinks", () => {
    expect(volumePlan(undefined, 20, () => true)).toEqual({ kind: "create" })
    expect(volumePlan(volume("20GiB"), 20, () => true)).toEqual({ kind: "keep" })
    expect(volumePlan(volume("20GiB"), 25, () => true)).toEqual({ kind: "grow", sizeGiB: 25 })
    expect(volumePlan(volume("20GiB"), 10, () => true)).toEqual({
      kind: "larger",
      sizeText: "20GiB",
    })
    expect(() => volumePlan(volume("20GiB"), 20, () => false)).toThrow(
      "not created by this installation",
    )
  })
})

describe("Incus sizes", () => {
  it("reads sizes with or without a unit, and nothing it cannot read", () => {
    expect(sizeBytesOf("4GiB")).toBe(4 * 1024 ** 3)
    expect(sizeBytesOf("4096MiB")).toBe(4 * 1024 ** 3)
    expect(sizeBytesOf("1GB")).toBe(1e9)
    expect(sizeBytesOf("512")).toBe(512)
    expect(sizeBytesOf("50%")).toBeUndefined()
    expect(sizeBytesOf(undefined)).toBeUndefined()
  })
})

describe("a bot VM made by an older dsh-bots", () => {
  const saved = "/home/bot/workspace/.dsh-vm-migrate/20261214T000000Z"
  const remote = (h: Harness) => sshCommands(h).map((command) => command.at(-1) as string)
  const at = (h: Harness) => {
    h.clock.now = Date.parse("2026-12-14T00:00:00.000Z")
  }
  async function oldVm() {
    const made = setup()
    at(made.h)
    made.h.incus.host.image = IMAGE_OLD
    await made.environment.ensure(target)
    made.h.incus.host.image = IMAGE_NOW
    made.h.digests.set(settings.helper, "9".repeat(64))
    made.h.commands.length = 0
    made.h.incus.log.length = 0
    return made
  }

  it("saves its home folder, creates it again from the current image on the same volume, and puts the home back", async () => {
    const { h, environment } = await oldVm()
    const steps: string[] = []
    const ensuring = environment.ensure(target, {
      progress: (phase) => {
        steps.push(phase)
        if (phase === "updating") h.digests.set(settings.helper, settings.helperHash)
      },
    })
    await ensuring
    expect(steps).toEqual(["connecting", "updating"])
    const commands = remote(h)
    const save = commands.findIndex((command) => command.includes("-cpf"))
    const restore = commands.findIndex((command) => command.includes("-xpf"))
    expect(save).toBeGreaterThan(-1)
    expect(restore).toBeGreaterThan(save)
    expect(commands[save]).toContain(`mkdir -p -- '${saved}'`)
    expect(commands[restore]).toContain(`'${saved}/home.tar'`)
    for (const kept of ["./workspace", "./.ssh", "./.cache", "./lost+found"]) {
      expect(commands[save]).toContain(`--exclude='${kept}'`)
      expect(commands[restore]).toContain(`--exclude='${kept}'`)
    }
    expect(h.incus.log.filter((line) => /^(destroy|create|volume)/.test(line))).toEqual([
      `destroy ${alias}`,
      `create ${alias}`,
    ])
    expect(h.incus.volumes.has(`dsh/${volumeName}`)).toBe(true)
    expect(h.incus.instances.get(alias)?.config["volatile.base_image"]).toBe(IMAGE_NOW)
    expect(h.incus.instances.get(alias)?.devices.workspace).toEqual({
      type: "disk",
      pool: "dsh",
      source: volumeName,
    })
    expect(JSON.parse(h.files.files.get(`${dir}/state.json`)?.content ?? "")).toEqual({
      version: 1,
      place: "incus SERVER dsh-bots",
    })
    expect(environment.upkeep.notices(target.id)).toEqual([])
    expect(h.egress).toHaveLength(2)
  })

  it("keeps the VM as it is and says why when its home folder cannot be saved", async () => {
    const { h, environment } = await oldVm()
    h.guest.save = {
      code: 2,
      stdout: "",
      stderr: "tar: ./.config/x: Cannot open: Permission denied",
    }
    const failure = await environment.ensure(target).catch((error: Error) => error)
    expect((failure as Error).message).toBe(
      `the bot VM (${alias}) must be created again because it is out of date (/opt/helper.js differs from sha256 ${"a".repeat(64)}), but its home folder could not be saved to ${saved} (exit 2): tar: ./.config/x: Cannot open: Permission denied; the VM is kept as it is`,
    )
    expect(h.incus.log.filter((line) => line.startsWith("destroy"))).toEqual([])
    expect(h.incus.instances.has(alias)).toBe(true)
    expect(JSON.parse(h.files.files.get(`${dir}/state.json`)?.content ?? "")).toEqual({
      version: 1,
      place: "incus SERVER dsh-bots",
    })
  })

  it("keeps the VM and says so when it does not answer over SSH, since its home cannot be saved", async () => {
    const { h, environment } = await oldVm()
    h.probe = Array(50).fill(255)
    await expect(environment.ensure(target)).rejects.toThrow(
      "the VM is kept as it is: its home folder cannot be saved while SSH does not answer, so it is not created again",
    )
    expect(h.incus.instances.has(alias)).toBe(true)
  })

  it("puts the home back on the next ensure when DSH stopped after deleting the old VM", async () => {
    const { h, environment } = await oldVm()
    const create = h.incus.client.create
    h.incus.client.create = async () => {
      throw new Error("DSH stopped here")
    }
    await expect(environment.ensure(target)).rejects.toThrow("DSH stopped here")
    expect(h.incus.instances.has(alias)).toBe(false)
    expect(JSON.parse(h.files.files.get(`${dir}/state.json`)?.content ?? "")).toEqual({
      version: 1,
      place: "incus SERVER dsh-bots",
      restore: saved,
    })
    h.incus.client.create = create
    h.digests.set(settings.helper, settings.helperHash)
    const again = setup({ incus: h.incus, files: h.files, digests: h.digests, clock: h.clock })
    await again.environment.ensure(target)
    expect(remote(again.h).some((command) => command.includes("-xpf"))).toBe(true)
    expect(JSON.parse(h.files.files.get(`${dir}/state.json`)?.content ?? "")).toEqual({
      version: 1,
      place: "incus SERVER dsh-bots",
    })
  })

  it("keeps the saved home and shows where it is when it cannot be put back", async () => {
    const { h, environment } = await oldVm()
    h.guest.restore = { code: 2, stdout: "", stderr: "tar: Unexpected EOF in archive" }
    await environment.ensure(target, {
      progress: (phase) => {
        if (phase === "updating") h.digests.set(settings.helper, settings.helperHash)
      },
    })
    const notice = {
      kind: "restore-failed",
      path: saved,
      reason: "exit 2: tar: Unexpected EOF in archive",
    }
    expect(environment.upkeep.notices(target.id)).toEqual([notice])
    expect(h.logs.some((line) => line.includes(`it is kept in ${saved}`))).toBe(true)
    h.commands.length = 0
    await environment.ensure(target)
    expect(remote(h).some((command) => command.includes("-xpf"))).toBe(false)
    expect(environment.upkeep.notices(target.id)).toEqual([notice])
    h.probe = [0, 0, 1]
    await environment.ensure(target)
    expect(environment.upkeep.notices(target.id)).toEqual([])
  })

  it("does not create a working VM again only because its image is older, but says so and offers it", async () => {
    const { h, environment } = await oldVm()
    h.digests.set(settings.helper, settings.helperHash)
    const changes: string[] = []
    environment.onChange((botId) => changes.push(botId))
    await environment.ensure(target)
    expect(h.incus.log.filter((line) => line.startsWith("destroy"))).toEqual([])
    expect(environment.upkeep.notices(target.id)).toEqual([
      { kind: "stale-image", image: IMAGE_OLD.slice(0, 12), current: IMAGE_NOW.slice(0, 12) },
    ])
    environment.upkeep.rebuild(target.id)
    expect(changes).toEqual([target.id])
    const steps: string[] = []
    await environment.ensure(target, { progress: (phase) => steps.push(phase) })
    expect(steps[0]).toBe("updating")
    expect(h.incus.log.filter((line) => line.startsWith("destroy"))).toEqual([`destroy ${alias}`])
    expect(remote(h).some((command) => command.includes("-xpf"))).toBe(true)
    expect(environment.upkeep.notices(target.id)).toEqual([])
    expect(() => environment.upkeep.rebuild("b0000009")).toThrow("has no VM here yet")
  })

  it("shows no image notice when the VM does not record its image", async () => {
    const { h, environment } = await oldVm()
    h.digests.set(settings.helper, settings.helperHash)
    delete h.incus.instances.get(alias)?.config["volatile.base_image"]
    await environment.ensure(target)
    expect(environment.upkeep.notices(target.id)).toEqual([])
  })

  it("asks bot-core to ensure a bot again when a session cannot use its VM, at most once a minute", async () => {
    const { h, environment } = setup()
    const changes: string[] = []
    environment.onChange((botId) => changes.push(botId))
    environment.fault(target.id, "helper digest differs")
    expect(changes).toEqual([])
    await environment.ensure(target)
    environment.fault(target.id, "SSH helper digest differs from the configured artifact")
    environment.fault(target.id, "SSH helper digest differs from the configured artifact")
    expect(changes).toEqual([target.id])
    h.clock.now += 60_000
    environment.fault(target.id, "Connection refused")
    expect(changes).toEqual([target.id, target.id])
  })
})

describe("a bot whose VM was made on another VM host", () => {
  const state = (h: Harness) => JSON.parse(h.files.files.get(`${dir}/state.json`)?.content ?? "")

  it("records the VM host a VM was made on, and keeps it current", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    expect(state(h)).toEqual({ version: 1, place: "incus SERVER dsh-bots" })
    await h.files.api.write(`${dir}/state.json`, `${JSON.stringify({ version: 1 })}\n`, 0o600)
    await environment.ensure(target)
    expect(state(h)).toEqual({ version: 1, place: "incus SERVER dsh-bots" })
  })

  it("does not make a new empty VM on another host, but says where it was and waits for a click", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    h.incus.instances.clear()
    h.incus.volumes.clear()
    h.place = "incus OTHER lab"
    h.incus.log.length = 0
    await expect(environment.ensure(target)).rejects.toThrow(
      "were made on another VM host (incus SERVER dsh-bots), not in the Incus project",
    )
    expect(h.incus.log.filter((line) => /^(create|volume)/.test(line))).toEqual([])
    expect(environment.upkeep.notices(target.id)).toEqual([
      { kind: "elsewhere", was: "incus SERVER dsh-bots", here: "incus OTHER lab" },
    ])
    environment.upkeep.rebuild(target.id)
    await environment.ensure(target)
    expect(h.incus.instances.has(alias)).toBe(true)
    expect(state(h)).toEqual({ version: 1, place: "incus OTHER lab" })
    expect(environment.upkeep.notices(target.id)).toEqual([])
  })

  it("asks the same of a bot from before 0.6.1 whose VM and workspace are not on the chosen host", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await h.files.api.write(`${dir}/state.json`, `${JSON.stringify({ version: 1 })}\n`, 0o600)
    h.incus.instances.clear()
    h.incus.volumes.clear()
    await expect(environment.ensure(target)).rejects.toThrow(
      "had a VM before, but neither its VM nor its workspace volume is in the Incus project",
    )
    expect(environment.upkeep.notices(target.id)).toEqual([
      { kind: "elsewhere", here: "incus SERVER dsh-bots" },
    ])
  })

  it("makes the VM again on the same host when only the VM is gone and the workspace is there", async () => {
    const { h, environment } = setup()
    await environment.ensure(target)
    await h.files.api.write(`${dir}/state.json`, `${JSON.stringify({ version: 1 })}\n`, 0o600)
    h.incus.instances.clear()
    await environment.ensure(target)
    expect(h.incus.instances.has(alias)).toBe(true)
    expect(environment.upkeep.notices(target.id)).toEqual([])
  })
})
