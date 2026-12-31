import { describe, expect, it } from "vitest"
import type { Attachment } from "../../../src/vm/host/backend/contract"
import { createIncusBackend } from "../../../src/vm/host/backend/incus/backend"
import type { IncusInstance } from "../../../src/vm/host/backend/incus/client"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../../../src/vm/host/backend/tags"
import {
  AUTOSTART,
  botExitNic,
  EXIT_TAG,
  GATEWAY_KEY_TAG,
  GATEWAY_TAG,
  gatewayNics,
} from "../../../src/vm/host/exit/nics"
import { DIRECT_NIC, linkOf, PUBLIC_KEY } from "./support"
import { exitIncus } from "./support-incus"

const RESOURCES = { cpus: 2, memoryMiB: 2048, rootDiskGiB: 16 }
const shape = (attachment: Attachment) => ({
  name: "dsh-bot-a1",
  resources: RESOURCES,
  workspace: "dsh-bot-a1-workspace",
  attachment,
})
const backendOf = () => {
  const fake = exitIncus()
  const backend = createIncusBackend({
    incus: fake.client,
    project: "dsh-bots",
    origin: "custom",
    uploadTimeoutMs: 1,
  })
  const exits = backend.exits
  if (exits === undefined) throw new Error("the Incus backend has no exits")
  return { fake, backend, exits }
}
const DIRECT = { kind: "direct" } as const
const TOKYO = { kind: "exit", exitId: "tokyo", network: "dshx-1" } as const
const spec = (attachment: Attachment) => ({
  ...shape(attachment),
  botId: "a1",
  owner: "me",
  description: "",
  image: "base",
  userData: "",
})
const found = (fake: ReturnType<typeof exitIncus>, name: string): IncusInstance => {
  const instance = fake.instances.get(name)
  if (instance === undefined) throw new Error(`no ${name}`)
  return instance
}

describe("a bot's VM on the direct route", () => {
  it("is made as before, with nothing about exits", async () => {
    const { fake, backend } = backendOf()
    await backend.instances.create(spec(DIRECT))
    const vm = found(fake, "dsh-bot-a1")
    expect(vm.devices.eth0).toEqual(DIRECT_NIC)
    expect(vm.config[AUTOSTART]).toBe("true")
    expect(vm.config).not.toHaveProperty(EXIT_TAG)
    expect(await backend.instances.change(shape(DIRECT))).toEqual({ kind: "none" })
  })
})

describe("a bot's VM on an exit", () => {
  it("is made on its own network, and does not start with the host", async () => {
    const { fake, backend } = backendOf()
    await backend.instances.create(spec(TOKYO))
    const vm = found(fake, "dsh-bot-a1")
    expect(vm.devices.eth0).toEqual(botExitNic("dshx-1"))
    expect(vm.config).toMatchObject({ [EXIT_TAG]: "tokyo", [AUTOSTART]: "false" })
    expect(vm.status).toBe("Stopped")
  })

  it("keeps its autostart, whichever it is", async () => {
    const { fake, backend, exits } = backendOf()
    await backend.instances.create(spec(TOKYO))
    for (const on of [true, false]) {
      await exits.setAutostart("dsh-bot-a1", on)
      expect(found(fake, "dsh-bot-a1").config[AUTOSTART]).toBe(String(on))
      expect(await backend.instances.change(shape(TOKYO))).toEqual({ kind: "none" })
    }
  })

  it.each([
    ["the direct route", TOKYO, DIRECT],
    ["another exit", TOKYO, { ...TOKYO, exitId: "osaka" }],
    ["another network", TOKYO, { ...TOKYO, network: "dshx-2" }],
    ["an exit, from the direct route", DIRECT, TOKYO],
  ])("is not moved to %s by a change of its size", async (_what, before, wanted) => {
    const { fake, backend } = backendOf()
    await backend.instances.create(spec(before))
    const devices = found(fake, "dsh-bot-a1").devices
    await expect(backend.instances.change(shape(wanted))).rejects.toThrow(/route/)
    await expect(backend.instances.conform(shape(wanted))).rejects.toThrow(/route/)
    expect(found(fake, "dsh-bot-a1").devices).toEqual(devices)
  })
})

describe("the exits of an Incus project", () => {
  it("reads its networks and rules, and no foreign VM's network is free", async () => {
    const { fake, exits } = backendOf()
    fake.add({ name: "theirs", devices: { eth0: botExitNic("dshx-3") } })
    expect(await exits.project()).toEqual({
      uplink: "dsh-bots",
      networks: ["dshx-1", "dshx-2", "dshx-3"],
      phoneNetworks: ["dshp-41", "dshp-42"],
      confirmed: "dshx-1,dshx-2,dshx-3,dshp-41,dshp-42",
    })
    const present = await exits.present("me")
    expect(present).toMatchObject({ gateways: [], bots: [], foreignNetworks: ["dshx-3"] })
  })

  it("has none when the project names no exit network", async () => {
    const { fake, exits } = backendOf()
    delete fake.project["user.dsh-bots.exit-networks"]
    expect((await exits.project()).networks).toEqual([])
  })

  it("moves a stopped VM and verifies its only NIC", async () => {
    const { fake, backend, exits } = backendOf()
    await backend.instances.create(spec(DIRECT))
    await exits.rewire("dsh-bot-a1", TOKYO)
    expect(await exits.verify("dsh-bot-a1", TOKYO)).toEqual({ kind: "pass" })
    expect(found(fake, "dsh-bot-a1").config).toMatchObject({
      [EXIT_TAG]: "tokyo",
      [AUTOSTART]: "false",
    })
    await exits.rewire("dsh-bot-a1", DIRECT)
    expect(await exits.verify("dsh-bot-a1", DIRECT)).toEqual({ kind: "pass" })
    expect(await exits.verify("dsh-bot-a1", TOKYO)).toMatchObject({ kind: "leak" })
    expect(found(fake, "dsh-bot-a1").devices.eth0).toEqual(DIRECT_NIC)
  })

  it("does not move a running VM", async () => {
    const { backend, exits } = backendOf()
    await backend.instances.create(spec(DIRECT))
    await backend.instances.start("dsh-bot-a1")
    await expect(exits.rewire("dsh-bot-a1", TOKYO)).rejects.toThrow(/runs/)
  })

  it("makes a small gateway that starts locked, and changes its NICs", async () => {
    const { fake, exits } = backendOf()
    const gateway = {
      exitId: "tokyo",
      publicKey: PUBLIC_KEY,
      uplink: "dsh-bots",
      links: [linkOf("a1", 1)],
    }
    expect(await exits.gateway("tokyo", "me")).toBeUndefined()
    await exits.createGateway({ ...gateway, owner: "me", image: "dsh-bot-exit" })
    const vm = found(fake, "dsh-exit-tokyo")
    expect(vm.config).toMatchObject({
      "limits.cpu": "1",
      "limits.memory": "512MiB",
      [GATEWAY_TAG]: "tokyo",
      [GATEWAY_KEY_TAG]: PUBLIC_KEY,
      [CONFIG_OWNER]: "me",
    })
    expect(vm.config).not.toHaveProperty(CONFIG_BOT_ID)
    await exits.wireGateway({ ...gateway, links: [linkOf("b2", 2)] })
    const { root: _, ...nics } = found(fake, "dsh-exit-tokyo").devices
    expect(nics).toEqual(gatewayNics({ ...gateway, links: [linkOf("b2", 2)] }))
    expect(await exits.gateway("tokyo", "me")).toMatchObject({
      status: "stopped",
      macs: { wan: expect.any(String), lan2: expect.any(String) },
    })
    expect((await exits.present("me")).gateways).toEqual([
      { exitId: "tokyo", publicKey: PUBLIC_KEY, networks: ["dshx-2"] },
    ])
    await exits.removeGateway("tokyo", "me")
    expect(fake.instances.size).toBe(0)
  })

  it("does not touch a gateway of another installation", async () => {
    const { fake, exits } = backendOf()
    fake.add({ name: "dsh-exit-tokyo", config: { [GATEWAY_TAG]: "tokyo", [CONFIG_OWNER]: "them" } })
    await expect(exits.gateway("tokyo", "me")).rejects.toThrow(/not created by this installation/)
    await expect(exits.removeGateway("tokyo", "me")).rejects.toThrow(/not created/)
    expect(fake.instances.size).toBe(1)
  })

  it("asks about every address of the uplink and the MAC of every bridge", async () => {
    const { exits } = backendOf()
    expect(await exits.hostQuestion([linkOf("a1", 2)])).toEqual({
      addresses: ["10.240.81.1"],
      bridges: [{ slot: 2, mac: "10:66:6a:ff:00:02" }],
    })
  })
})
