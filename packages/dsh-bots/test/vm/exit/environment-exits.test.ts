import type { BotEnvironmentTarget, BotRoute, BotRouteRecord } from "@loutres/dsh-bot-core"
import { EnvironmentHeldError } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { createIncusBackend } from "../../../src/vm/host/backend/incus/backend"
import type { IncusClient, IncusVolume } from "../../../src/vm/host/backend/incus/client"
import {
  type CommandResult,
  createVmEnvironment,
  type EnvironmentDeps,
} from "../../../src/vm/host/environment"
import { createExitManager } from "../../../src/vm/host/exit/manager"
import { AUTOSTART, EXIT_TAG } from "../../../src/vm/host/exit/nics"
import { PrivateKey } from "../../../src/vm/host/exit/private-key"
import { publicKeyOf } from "../../../src/vm/node/wireguard-key"
import { VM_SETTINGS } from "../support/settings"
import { TUNNEL_TEXT } from "./support"
import { fakeGateway } from "./support-gateway"
import { exitIncus } from "./support-incus"
import { fakeRecords, routeRecord } from "./support-records"

const DIRECT: BotRoute = { kind: "direct" }
const TOKYO: BotRoute = { kind: "exit", exitId: "vpn-1" }
const EXIT_IP = "198.51.100.7"
const VM = "dsh-bot-a1"

const publicOf = (text: string) => {
  const key = PrivateKey.parse(text)
  if (key === undefined) throw new Error("not a key")
  return publicKeyOf(key)
}

interface BotAnswers {
  ip: string | undefined
  ipv6: "open" | "closed"
  reached: string[]
}

async function setup(patch: Partial<EnvironmentDeps> = {}, supported = true) {
  const volumes = new Map<string, IncusVolume>()
  const incus = exitIncus({
    volume: async (_pool, name) => volumes.get(name),
    volumes: async () => [...volumes.values()],
    async createVolume(spec) {
      volumes.set(spec.name, {
        name: spec.name,
        contentType: spec.contentType,
        config: spec.config,
        usedBy: [],
      })
    },
    async patchVolume(_pool, name, config) {
      const found = volumes.get(name)
      if (found !== undefined) {
        volumes.set(name, { ...found, config: { ...found.config, ...config } })
      }
    },
  } satisfies Partial<IncusClient>)
  const networksAtStart: (string | undefined)[] = []
  const setState = incus.client.setState.bind(incus.client)
  const broken = new Set<string>()
  incus.client.setState = async (name, action, signal) => {
    if (broken.has(`${action} ${name}`)) throw new Error(`${action} is broken`)
    if (action === "start" && name === VM) {
      networksAtStart.push(incus.required(VM).devices.eth0?.network)
    }
    await setState(name, action, signal)
  }
  const update = incus.client.update.bind(incus.client)
  incus.client.update = async (name, change, signal) => {
    if (broken.has(`update ${name}`)) throw new Error("update is broken")
    await update(name, change, signal)
  }
  const { records, exits, routes } = fakeRecords()
  const gateway = fakeGateway(publicOf)
  const bot: BotAnswers = { ip: EXIT_IP, ipv6: "closed", reached: [] }
  const files = new Map<string, string>()
  const logs: string[] = []
  const clock = { now: 0 }
  const incusBackend = createIncusBackend({
    incus: incus.client,
    project: "dsh-bots",
    origin: "custom",
    uploadTimeoutMs: 1,
  })
  const host = incusBackend.exits
  if (host === undefined) throw new Error("no exits")
  const backend = async () => ({
    ...incusBackend,
    exits: { ...host, runner: () => gateway.run },
  })
  const secrets = new Map<string, string>()
  const manager = createExitManager(
    { owner: VM_SETTINGS.owner, image: "dsh-bot-exit" },
    {
      backend,
      records,
      secretOf: (exitId) => ({
        read: async () => secrets.get(exitId),
        write: async (secret) => void secrets.set(exitId, secret),
        clear: async () => void secrets.delete(exitId),
      }),
      publicKeyOf,
      newId: () => "vpn-1",
      sleep: async (ms) => {
        clock.now += ms
      },
      now: () => clock.now,
      place: async () => "here",
      image: { state: async () => "ready", ready: async () => {} },
      log: (message) => logs.push(message),
      signal: new AbortController().signal,
    },
  )
  const answer = (command: string): CommandResult => {
    if (command.startsWith("sha256sum")) {
      const { helper, helperHash } = VM_SETTINGS
      return { code: 0, stdout: `${helperHash}  ${helper}\n`, stderr: "" }
    }
    if (command.includes("am.i.mullvad.net")) {
      const exit =
        bot.ip === undefined
          ? "exit-failed 28"
          : `exit ${JSON.stringify({ ip: bot.ip, mullvad_exit_ip: true })}`
      const lines = ["gateway 10.241.1.1", ...bot.reached.map((to) => `open ${to}`), exit]
      return { code: 0, stdout: [...lines, `ipv6 ${bot.ipv6}`, "end", ""].join("\n"), stderr: "" }
    }
    return { code: 0, stdout: "gateway 10.0.0.1\n", stderr: "" }
  }
  const { exits: _, ...withoutExits } = incusBackend
  const environment = createVmEnvironment(VM_SETTINGS, {
    backend: async () => (supported ? backend() : withoutExits),
    place: async () => "here",
    image: { ready: async () => {} },
    egress: () => {},
    exits: { ...manager, records },
    files: {
      read: async (path) => files.get(path),
      write: async (path, content) => void files.set(path, content),
      mkdir: async () => {},
      remove: async (path) => void files.delete(path),
    },
    hostRipgrep: async () => VM_SETTINGS.guestRipgrep,
    async run(file, args) {
      if (file === "ssh-keygen") {
        const path = args[args.indexOf("-f") + 1] as string
        files.set(path, "PRIVATE")
        files.set(`${path}.pub`, "ssh-ed25519 PUB x\n")
        return { code: 0, stdout: "", stderr: "" }
      }
      return answer(args.at(-1) ?? "")
    },
    sleep: async (ms) => {
      clock.now += ms
    },
    now: () => clock.now,
    log: (message) => logs.push(message),
    ...patch,
  })
  const asked: string[] = []
  environment.onChange((botId) => asked.push(botId))
  manager.onStandingChange((exitId) => environment.exitChanged(exitId))
  await manager.add({ label: "Tokyo", config: TUNNEL_TEXT })
  const target = (): BotEnvironmentTarget => ({
    id: "a1",
    name: "Ada",
    toolExecution: "native",
    spec: { cpus: 2, memoryMiB: 2048, diskGiB: 10 },
    route: routes.get("a1") ?? null,
  })
  return {
    asked,
    duringImageCheck(work: () => Promise<void>) {
      const { alias } = incus.client
      incus.client.alias = async (name, signal) => {
        incus.client.alias = alias
        await work()
        return alias(name, signal)
      }
    },
    environment,
    manager,
    incus,
    records,
    exits,
    routes,
    gateway,
    bot,
    logs,
    broken,
    networksAtStart,
    choose: (route: BotRoute, releasedFrom: string | null = null) =>
      routes.set("a1", routeRecord(route, releasedFrom)),
    ensure: () => environment.ensure(target()),
    vm: () => incus.required(VM),
    route: (): BotRouteRecord | undefined => routes.get("a1"),
  }
}

async function onDirect() {
  const s = await setup()
  s.choose(DIRECT)
  await s.ensure()
  return s
}

async function onExit() {
  const s = await setup()
  s.choose(TOKYO)
  await s.ensure()
  return s
}

const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("it did not fail")
    },
    (error: unknown) => error,
  )

describe("a bot whose route is an exit", () => {
  it("is made on its own network, starts once, and only behind an open gateway", async () => {
    const s = await onExit()
    expect(s.networksAtStart).toEqual(["dshx-1"])
    expect(s.vm()).toMatchObject({
      status: "Running",
      config: { [EXIT_TAG]: "vpn-1", [AUTOSTART]: "true" },
    })
    expect(s.gateway.status()).toMatchObject({ state: "open" })
    expect(s.incus.log.indexOf("start dsh-exit-vpn-1")).toBeLessThan(
      s.incus.log.indexOf(`start ${VM}`),
    )
  })

  it("is not started while the exit does not work", async () => {
    const s = await setup()
    s.gateway.answers.handshakeAgeS = null
    s.choose(TOKYO)
    const error = await failureOf(s.ensure())
    expect(String(error)).toMatch(/does not work now/)
    expect(error).not.toBeInstanceOf(EnvironmentHeldError)
    expect(s.networksAtStart).toEqual([])
    expect(s.vm().config[AUTOSTART]).toBe("false")
  })

  it("stays on the exit when it is ensured again, and when its size changes", async () => {
    const s = await onExit()
    await s.ensure()
    await s.environment.ensure({
      id: "a1",
      name: "Ada",
      toolExecution: "native",
      spec: { cpus: 4, memoryMiB: 4096, diskGiB: 10 },
      route: s.route() ?? null,
    })
    expect(s.vm().config["limits.cpu"]).toBe("4")
    expect(s.networksAtStart).toEqual(["dshx-1", "dshx-1"])
    expect(s.vm().config[AUTOSTART]).toBe("true")
  })

  it("is created again on the exit, with its new MAC let through", async () => {
    const s = await onExit()
    const before = s.vm().config["volatile.eth0.hwaddr"]
    s.environment.upkeep.rebuild("a1")
    await s.ensure()
    const after = s.vm().config["volatile.eth0.hwaddr"]
    expect(after).not.toBe(before)
    expect(s.networksAtStart).toEqual(["dshx-1", "dshx-1"])
    expect(s.gateway.status()).toMatchObject({ links: [{ botMac: after }] })
  })

  it("keeps running but is not ready while the exit is down", async () => {
    const s = await onExit()
    s.gateway.answers.handshakeAgeS = 900
    await expect(s.ensure()).rejects.toThrow(/does not work now/)
    expect(s.vm().status).toBe("Running")
    s.gateway.answers.handshakeAgeS = 1
    await s.ensure()
  })

  it("is stopped for good when its exit is in quarantine", async () => {
    const s = await onExit()
    s.gateway.set({ state: "broken", rules: "?", reason: "half open" })
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.route()?.hold).toBeNull()
    await s.manager.clear("vpn-1")
    await s.ensure()
    expect(s.vm()).toMatchObject({ status: "Running", config: { [AUTOSTART]: "true" } })
  })

  it.each([
    ["leaves from another address", { ip: "203.0.113.5" }],
    ["has IPv6", { ipv6: "open" as const }],
    ["reaches a private network", { reached: ["192.168.1.1:80"] }],
  ])("is stopped and held alone when it %s", async (_what, change) => {
    const s = await onExit()
    Object.assign(s.bot, change)
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.route()?.hold).not.toBeNull()
    expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
    Object.assign(s.bot, { ip: EXIT_IP, ipv6: "closed", reached: [] })
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm().status).toBe("Stopped")
    s.choose(TOKYO)
    await s.ensure()
    expect(s.vm().status).toBe("Running")
  })
})

describe("switching a bot to an exit", () => {
  it("stops the VM, moves its only NIC, and starts it there", async () => {
    const s = await onDirect()
    s.choose(TOKYO)
    await s.ensure()
    expect(s.networksAtStart).toEqual(["dsh-bots", "dshx-1"])
    expect(s.vm()).toMatchObject({ status: "Running", config: { [AUTOSTART]: "true" } })
  })

  it("stops the VM first, and keeps it stopped while the exit does not work", async () => {
    const s = await onDirect()
    s.gateway.answers.handshakeAgeS = null
    s.choose(TOKYO)
    const error = await failureOf(s.ensure())
    expect(String(error)).toMatch(/no recent handshake/)
    expect(error).not.toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.incus.log.indexOf(`stop ${VM}`)).toBeLessThan(
      s.incus.log.indexOf("create dsh-exit-vpn-1"),
    )
    s.gateway.answers.handshakeAgeS = 1
    await s.ensure()
    expect(s.networksAtStart).toEqual(["dsh-bots", "dshx-1"])
  })

  it.each([
    ["no network is free", "user.dsh-bots.exit-networks", ""],
    ["the rules are not confirmed", "user.dsh-bots.exit-rules", ""],
  ])("stops the VM when %s", async (_what, key, value) => {
    const s = await onDirect()
    s.incus.project[key] = value
    s.choose(TOKYO)
    await expect(s.ensure()).rejects.toThrow()
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.networksAtStart).toEqual(["dsh-bots"])
  })

  it("stops the VM when the chosen exit is in quarantine", async () => {
    const s = await onDirect()
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      quarantine: { reason: "half open", at: 1 },
    }))
    s.choose(TOKYO)
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm().status).toBe("Stopped")
  })

  it.each([`stop ${VM}`, `update ${VM}`, `start ${VM}`])(
    "never starts the VM on the usual network again when %s fails",
    async (step) => {
      const s = await onDirect()
      s.choose(TOKYO)
      s.broken.add(step)
      await expect(s.ensure()).rejects.toThrow(/broken/)
      expect(s.vm().config[AUTOSTART]).toBe("false")
      const starts = s.networksAtStart.slice(1)
      expect(starts.every((network) => network === "dshx-1")).toBe(true)
      s.broken.clear()
      await s.ensure()
      expect(s.networksAtStart.at(-1)).toBe("dshx-1")
      expect(s.networksAtStart.filter((network) => network === "dsh-bots")).toHaveLength(1)
    },
  )

  it("holds the bot when its first check there is a leak", async () => {
    const s = await onDirect()
    s.bot.ip = "203.0.113.5"
    s.choose(TOKYO)
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.route()?.hold).not.toBeNull()
  })

  it("keeps the workspace volume", async () => {
    const s = await onDirect()
    s.choose(TOKYO)
    await s.ensure()
    expect(s.vm().devices.workspace?.source).toBe("dsh-bot-a1-workspace")
    expect(s.incus.log.filter((line) => line.startsWith("destroy"))).toEqual([])
  })
})

describe("switching a bot back to the direct route", () => {
  it("moves the VM only when its owner released it, then frees the network", async () => {
    const s = await onExit()
    s.choose(DIRECT, await s.manager.heldExit(VM))
    await s.ensure()
    expect(s.networksAtStart).toEqual(["dshx-1", "dsh-bots"])
    expect(s.vm().config).toMatchObject({ [EXIT_TAG]: "", [AUTOSTART]: "true" })
    expect(s.exits.get("vpn-1")?.links).toEqual([])
    await s.ensure()
  })

  it("stops the VM when a direct record says nothing of its exit", async () => {
    const s = await onExit()
    s.choose(DIRECT)
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
    expect(s.networksAtStart).toEqual(["dshx-1"])
  })
})

describe("a bot without a record of its route", () => {
  it("gets no VM", async () => {
    const s = await setup()
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.incus.instances.has(VM)).toBe(false)
  })

  it("is not started, and its VM on an exit is stopped", async () => {
    const s = await onExit()
    s.routes.delete("a1")
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm().status).toBe("Stopped")
    const direct = await onDirect()
    direct.routes.delete("a1")
    expect(await failureOf(direct.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(direct.vm().status).toBe("Stopped")
  })
})

describe("a VM host without exits", () => {
  const without = async () => {
    const s = await setup({}, false)
    return { ...s, vmIn: (status: string) => s.vm().status === status }
  }

  it("stops a running VM whose route is an exit", async () => {
    const s = await without()
    s.choose(DIRECT)
    await s.ensure()
    s.choose(TOKYO)
    await expect(s.environment.openGuest(VM)).rejects.toThrow(/route/)
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vmIn("Stopped")).toBe(true)
  })

  it("refuses a bot whose route is an exit or unknown", async () => {
    const s = await without()
    expect(String(await failureOf(s.ensure()))).toMatch(/no record of its route/)
    s.choose(TOKYO)
    const error = await failureOf(s.ensure())
    expect(error).toBeInstanceOf(EnvironmentHeldError)
    expect(String(error)).toMatch(/cannot have VPN exits/)
  })
})

describe("opening a bot's VM", () => {
  const opened = (s: Awaited<ReturnType<typeof onDirect>>) => {
    const instances: string[] = []
    s.incus.client.exec = async (name) => {
      instances.push(name)
      throw new Error("the test opens nothing")
    }
    return instances
  }

  it("is allowed on the route its record names", async () => {
    for (const s of [await onDirect(), await onExit()]) {
      const instances = opened(s)
      await expect(s.environment.openGuest(VM)).rejects.toThrow("the test opens nothing")
      expect(instances).toEqual([VM])
    }
  })

  it.each([
    ["the owner chose an exit", (s: Awaited<ReturnType<typeof onDirect>>) => s.choose(TOKYO)],
    ["the record is lost", (s: Awaited<ReturnType<typeof onDirect>>) => s.routes.delete("a1")],
    [
      "the bot is on hold",
      (s: Awaited<ReturnType<typeof onDirect>>) => s.records.holdBot("a1", "another address"),
    ],
  ])("is refused as soon as %s", async (_what, change) => {
    const s = await onDirect()
    const instances = opened(s)
    await change(s)
    await expect(s.environment.openGuest(VM)).rejects.toThrow(/route/)
    expect(instances).toEqual([])
  })

  it("is refused while its exit is in quarantine", async () => {
    const s = await onExit()
    const instances = opened(s)
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      quarantine: { reason: "half open", at: 1 },
    }))
    await expect(s.environment.openGuest(VM)).rejects.toThrow(/quarantine/)
    expect(instances).toEqual([])
  })
})

describe("an exit that changes while a bot gets ready", () => {
  it("stops the VM when the exit went into quarantine after the bot passed", async () => {
    const s = await onExit()
    s.duringImageCheck(async () => {
      s.gateway.set({ state: "broken", rules: "?", reason: "half open" })
      await s.manager.check()
    })
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm()).toMatchObject({ status: "Stopped", config: { [AUTOSTART]: "false" } })
  })

  it("is not ready when the exit went down, and is asked for again at its end", async () => {
    const s = await onExit()
    s.asked.length = 0
    s.duringImageCheck(async () => {
      s.gateway.answers.handshakeAgeS = 900
      await s.manager.check()
      expect(s.asked).toEqual([])
    })
    await expect(s.ensure()).rejects.toThrow(/does not work now/)
    expect(s.asked).toEqual(["a1"])
  })

  it("is not asked for again when it ended well", async () => {
    const s = await onExit()
    expect(s.asked).toEqual([])
  })
})

describe("the NIC of a bot on an exit", () => {
  it("is checked again and again, and a changed one stops the bot", async () => {
    const s = await onExit()
    await s.environment.checkRoutes()
    expect(s.asked).toEqual([])
    const vm = s.vm()
    const { "security.mac_filtering": _, ...eth0 } = vm.devices.eth0 ?? {}
    s.incus.add({ ...vm, devices: { ...vm.devices, eth0 } })
    await s.environment.checkRoutes()
    expect(s.asked).toEqual(["a1"])
    expect(await failureOf(s.ensure())).toBeInstanceOf(EnvironmentHeldError)
    expect(s.vm().status).toBe("Stopped")
    expect(s.route()?.hold).not.toBeNull()
  })
})

describe("a route check that fails for one bot", () => {
  it("does not end the checks", async () => {
    const s = await onExit()
    const { instance } = s.incus.client
    s.incus.client.instance = async () => {
      throw new Error("the VM host is busy")
    }
    await s.environment.checkRoutes()
    s.incus.client.instance = instance
    expect(s.asked).toEqual([])
    expect(s.logs.join()).toContain("the VM host is busy")
  })
})

describe("a bot that is deleted", () => {
  it("frees its network after its VM is gone", async () => {
    const s = await onExit()
    s.routes.delete("a1")
    await s.environment.remove("a1")
    expect(s.incus.instances.has(VM)).toBe(false)
    expect(s.exits.get("vpn-1")?.links).toEqual([])
  })
})

describe("telling bot-core about an exit", () => {
  it("asks to ensure the bots of that exit again", async () => {
    const s = await onExit()
    s.environment.exitChanged("vpn-2")
    expect(s.asked).toEqual([])
    s.environment.exitChanged("vpn-1")
    expect(s.asked).toEqual(["a1"])
  })
})
