import { describe, expect, it } from "vitest"
import { CONFIG_BOT_ID } from "../../../src/vm/host/backend/tags"
import { botExitNic, EXIT_TAG, gatewayNics, gatewayTags } from "../../../src/vm/host/exit/nics"
import {
  botFactsOf,
  gatewayFactsOf,
  linkBot,
  type PresentExits,
  planExit,
  recordProblem,
  unlinkBot,
} from "../../../src/vm/host/exit/registry"
import { parseTunnelConfig } from "../../../src/vm/host/exit/tunnel-config"
import { exitRecord, instance, linkOf, PUBLIC_KEY, RELAY_KEY, TUNNEL_TEXT } from "./support"

const NETWORKS = ["dshx-1", "dshx-2", "dshx-3"]
const NOTHING: PresentExits = {
  gateways: [],
  bots: [],
  exitNetworks: NETWORKS,
  phoneNetworks: ["dshp-41"],
}
const vmOf = (botId: string, network: string, exitId = "") =>
  botFactsOf(
    instance({
      name: `dsh-bot-${botId}`,
      config: { [CONFIG_BOT_ID]: botId, [EXIT_TAG]: exitId },
      devices: { eth0: botExitNic(network) },
    }),
  )
const plan = (change: Partial<Parameters<typeof planExit>[0]> = {}) =>
  planExit({
    id: "tokyo",
    label: "Tokyo",
    config: parseTunnelConfig(TUNNEL_TEXT),
    publicKey: PUBLIC_KEY,
    exits: new Map(),
    present: NOTHING,
    now: 5,
    ...change,
  })
const osaka = exitRecord({ publicKey: RELAY_KEY })
const gatewayOf = (id: string, record = exitRecord()) =>
  gatewayFactsOf(
    instance({
      name: `dsh-exit-${id}`,
      config: gatewayTags(id, record.publicKey),
      devices: gatewayNics({ exitId: id, uplink: "dsh-bots", links: record.links }),
    }),
  )

describe("registering an exit", () => {
  it("keeps no private key", () => {
    expect(plan()).toEqual({ ok: true, record: exitRecord() })
  })

  it.each([
    ["the same key", { exits: new Map([["osaka", exitRecord()]]) }, "same-key"],
    ["a taken id", { exits: new Map([["tokyo", osaka]]) }, "same-id"],
    ["an id that cannot name a VM", { id: "To kyo" }, "bad-id"],
    ["an empty label", { label: " " }, "bad-label"],
  ])("refuses %s", (_what, change, code) => {
    expect(plan(change)).toMatchObject({ ok: false, code })
  })

  it("refuses while a gateway or a bot belongs to an exit whose record was lost", () => {
    const lost = { ...NOTHING, gateways: [gatewayOf("osaka")] }
    expect(plan({ present: lost })).toMatchObject({ ok: false, code: "unrecorded" })
    const bot = { ...NOTHING, bots: [vmOf("a1", "dshx-1", "osaka")] }
    expect(plan({ present: bot })).toMatchObject({ ok: false, code: "unrecorded" })
  })
})

describe("the records against what the VM host has", () => {
  const record = exitRecord({ links: [linkOf("a1", 1)] })
  const exits = new Map([["tokyo", record]])

  it("agree", () => {
    const present = {
      ...NOTHING,
      gateways: [gatewayOf("tokyo", record)],
      bots: [vmOf("a1", "dshx-1", "tokyo"), vmOf("b2", "dsh-bots")],
    }
    expect(recordProblem(exits, present)).toBeUndefined()
    expect(recordProblem(exits, NOTHING)).toBeUndefined()
  })

  it.each([
    ["another key", gatewayOf("tokyo", { ...record, publicKey: RELAY_KEY })],
    ["a network no bot of it has", gatewayOf("tokyo", { ...record, links: [linkOf("a1", 2)] })],
    ["no record", gatewayOf("osaka", record)],
  ])("disagree with a gateway with %s", (_what, gateway) => {
    expect(recordProblem(exits, { ...NOTHING, gateways: [gateway] })).toBeTruthy()
  })
})

describe("the records against the networks the bots' VMs are on", () => {
  const exits = new Map([
    ["tokyo", exitRecord({ links: [linkOf("a1", 1)] })],
    ["osaka", exitRecord({ publicKey: RELAY_KEY, links: [linkOf("a1", 2), linkOf("b2", 3)] })],
  ])
  const problem = (...bots: ReturnType<typeof vmOf>[]) => recordProblem(exits, { ...NOTHING, bots })

  it("agree while a bot moves from one exit to another", () => {
    expect(problem(vmOf("a1", "dshx-1", "tokyo"))).toBeUndefined()
    expect(problem(vmOf("a1", "dshx-2", "osaka"))).toBeUndefined()
  })

  it("disagree when a VM is on a network that is not its own", () => {
    expect(problem(vmOf("a1", "dshx-3", "tokyo"))).toContain("dshx-3")
    expect(problem(vmOf("c3", "dshx-1", "tokyo"))).toContain("dshx-1")
  })

  it("disagree when a VM without a tag is still on an exit's network", () => {
    expect(problem(vmOf("c3", "dshx-1"))).toContain("dshx-1")
    expect(problem(vmOf("c3", "dsh-bots"))).toBeUndefined()
  })
})

describe("linking a bot to an exit", () => {
  const link = (
    exits: Map<string, ReturnType<typeof exitRecord>>,
    botId: string,
    exitId = "tokyo",
    present: Parameters<typeof linkBot>[0]["present"] = NOTHING,
  ) => linkBot({ exits, exitId, botId, present, assignable: present.exitNetworks })

  it("gives every bot a network of its own, also across exits", () => {
    const exits = new Map([
      ["tokyo", exitRecord({ links: [linkOf("a1", 1)] })],
      ["osaka", exitRecord({ publicKey: RELAY_KEY, links: [linkOf("c3", 2)] })],
    ])
    expect(link(exits, "b2")).toMatchObject({
      ok: true,
      record: { links: [linkOf("a1", 1), linkOf("b2", 3)] },
    })
  })

  it("keeps the network a bot has", () => {
    const record = exitRecord({ links: [linkOf("a1", 2)] })
    expect(link(new Map([["tokyo", record]]), "a1")).toEqual({ ok: true, record })
  })

  describe("a bot that has one, while something else does not match", () => {
    const record = exitRecord({ links: [linkOf("a1", 1)] })
    const exits = new Map([["tokyo", record]])
    const own = vmOf("a1", "dshx-1", "tokyo")
    const codeOf = (present: Partial<PresentExits>, botId = "a1") => {
      const plan = link(exits, botId, "tokyo", { ...NOTHING, bots: [own], ...present })
      return plan.ok ? "ok" : plan.code
    }

    it("goes on, but no other bot gets a network", () => {
      const stray = { bots: [own, vmOf("zz", "dshx-3", "lost")] }
      expect(codeOf(stray)).toBe("ok")
      expect(codeOf(stray, "b2")).toBe("unrecorded")
      const lost = { gateways: [gatewayOf("osaka", exitRecord({ publicKey: RELAY_KEY }))] }
      expect(codeOf(lost)).toBe("ok")
      expect(codeOf(lost, "b2")).toBe("unrecorded")
    })

    it("stops when it is about the bot, its network or its exit", () => {
      expect(codeOf({ bots: [own, vmOf("zz", "dshx-1", "lost")] })).toBe("unrecorded")
      expect(codeOf({ bots: [vmOf("a1", "dshx-2", "tokyo")] })).toBe("unrecorded")
      expect(codeOf({ gateways: [gatewayOf("osaka", record)] })).toBe("unrecorded")
      const rekeyed = gatewayOf("tokyo", { ...record, publicKey: RELAY_KEY })
      expect(codeOf({ gateways: [rekeyed] })).toBe("unrecorded")
    })
  })

  it("gives a network that became free to the next bot", () => {
    const record = exitRecord({ links: [linkOf("a1", 1), linkOf("b2", 2)] })
    const left = unlinkBot(record, "a1")
    expect(left.links).toEqual([linkOf("b2", 2)])
    expect(link(new Map([["tokyo", left]]), "c3")).toMatchObject({
      ok: true,
      record: { links: [linkOf("b2", 2), linkOf("c3", 1)] },
    })
  })

  it("refuses when the VM host has no free network", () => {
    const links = NETWORKS.map((_, at) => linkOf(`b${at}`, at + 1))
    const full = new Map([["tokyo", exitRecord({ links })]])
    expect(link(full, "a1")).toMatchObject({ ok: false, code: "no-network" })
  })

  it("refuses when the exit has as many bots as one gateway takes", () => {
    const many = Array.from({ length: 16 }, (_, at) => `dshx-${at + 1}`)
    const joining = (bots: number, phones = 0) => {
      const links = Array.from({ length: bots }, (_, at) => linkOf(`b${at}`, at + 1))
      return linkBot({
        exits: new Map([
          [
            "tokyo",
            exitRecord({
              links,
              phones: Array.from({ length: phones }, (_, at) => ({
                phoneId: `p${at}`,
                botId: "b0",
                network: `dshp-${at + 50}`,
                slot: bots + at + 1,
                mac: `3c:b0:ed:00:01:0${at}`,
              })),
            }),
          ],
        ]),
        exitId: "tokyo",
        botId: "a1",
        present: { ...NOTHING, exitNetworks: many },
        assignable: many,
      })
    }
    expect(joining(7)).toMatchObject({ ok: true })
    expect(joining(5, 2)).toMatchObject({ ok: true })
    expect(joining(5, 3)).toMatchObject({ ok: false, code: "full" })
    expect(joining(8)).toMatchObject({
      ok: false,
      code: "full",
      reason: "an exit takes at most 8 bots and phones",
    })
  })

  it("does not give away a network a bot's VM is still on", () => {
    const record = exitRecord({ links: [linkOf("a1", 1)] })
    const left = new Map([["tokyo", unlinkBot(record, "a1")]])
    for (const vm of [vmOf("a1", "dshx-1", "tokyo"), vmOf("a1", "dshx-1")]) {
      expect(link(left, "b2", "tokyo", { ...NOTHING, bots: [vm] })).toMatchObject({
        ok: false,
        code: "unrecorded",
      })
    }
    const moved = { ...NOTHING, bots: [vmOf("a1", "dsh-bots")] }
    expect(link(left, "b2", "tokyo", moved)).toMatchObject({
      ok: true,
      record: { links: [linkOf("b2", 1)] },
    })
  })

  it("refuses while a record is lost, so no network is given twice", () => {
    const exits = new Map([["tokyo", exitRecord()]])
    const lost = gatewayOf("osaka", exitRecord({ links: [linkOf("c3", 1)] }))
    expect(link(exits, "a1", "tokyo", { ...NOTHING, gateways: [lost] })).toMatchObject({
      ok: false,
      code: "unrecorded",
    })
    expect(link(exits, "a1", "paris")).toMatchObject({ ok: false, code: "no-exit" })
  })
})
