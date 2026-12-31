import { describe, expect, it } from "vitest"
import type { IncusDevice } from "../../../src/vm/host/backend/incus/client"
import type { GatewayStatus } from "../../../src/vm/host/exit/contract"
import { botExitNic, gatewayNics } from "../../../src/vm/host/exit/nics"
import {
  combined,
  judgeBot,
  judgeExit,
  judgeGateway,
  judgeGatewayNics,
  judgeHost,
  judgeHostRules,
  judgeNics,
  responseTo,
} from "../../../src/vm/host/exit/verdict"
import { DIRECT_NIC, exitRecord, instance, linkOf } from "./support"

const record = exitRecord()
const links = [{ slot: 1, nicMac: "10:66:6a:00:00:b1", botMac: "10:66:6a:00:00:01" }]
const OTHER = { slot: 2, nicMac: "10:66:6a:00:00:b2", botMac: "10:66:6a:00:00:02" }
const status: Extract<GatewayStatus, { state: "open" }> = {
  state: "open",
  rules: "d1",
  publicKey: record.publicKey,
  relay: record.relay,
  address: record.address,
  links,
  dhcp: "active",
  handshakeAgeS: 20,
  defaultRoute: "tunnel",
}
const expected = { record, rules: "d1", links }

describe("the NICs of a bot's VM", () => {
  const nics = (devices: Record<string, typeof DIRECT_NIC>) =>
    judgeNics(instance({ devices }), "dshx-1")

  it("pass with one isolated NIC on the exit's network", () => {
    expect(nics({ eth0: botExitNic("dshx-1") })).toEqual({ kind: "pass" })
  })

  it.each([
    ["the direct network", { eth0: DIRECT_NIC }],
    ["another exit", { eth0: botExitNic("dshx-2") }],
    ["a second NIC", { eth0: botExitNic("dshx-1"), eth1: DIRECT_NIC }],
    ["no NIC", {}],
    ["no isolation", { eth0: { ...botExitNic("dshx-1"), "security.port_isolation": "false" } }],
    ["no MAC filter", { eth0: { ...botExitNic("dshx-1"), "security.mac_filtering": "" } }],
    ["no IPv6 filter", { eth0: { ...botExitNic("dshx-1"), "security.ipv6_filtering": "" } }],
  ])("are a leak with %s", (_what, devices) => {
    expect(nics(devices).kind).toBe("leak")
  })
})

describe("the gateway", () => {
  it("passes when it is what DSH set up", () => {
    expect(judgeGateway(status, expected)).toEqual({ kind: "pass" })
  })

  it.each([
    ["changed rules", { rules: "d2" }],
    ["another route", { defaultRoute: "other" as const }],
    ["another key", { publicKey: "x" }],
    ["another relay", { relay: { ...record.relay, address: "192.0.2.9" } }],
    ["another address", { address: "10.64.9.9" }],
    ["an unknown bot", { links: [...links, OTHER] }],
  ])("is a leak with %s", (_what, change) => {
    expect(judgeGateway({ ...status, ...change }, expected).kind).toBe("leak")
  })

  it.each([
    ["no handshake", { ...status, handshakeAgeS: null }],
    ["an old handshake", { ...status, handshakeAgeS: 181 }],
    ["a missing bot", { ...status, links: [] }],
    ["no DHCP server", { ...status, dhcp: "inactive" } as const],
    ["the lock", { state: "locked", rules: "d0" } as const],
  ])("is an outage with %s", (_what, found) => {
    expect(judgeGateway(found, expected).kind).toBe("outage")
  })
})

describe("a gateway that is neither open nor locked", () => {
  it("is a leak", () => {
    const broken = { state: "broken", rules: "d2", reason: "its rules changed" } as const
    expect(judgeGateway(broken, expected)).toEqual({
      kind: "leak",
      problems: ["the gateway is neither open nor locked: its rules changed"],
    })
  })
})

describe("the gateway's NICs", () => {
  const own = { exitId: "tokyo", uplink: "dsh-bots", links: [linkOf("a1", 1), linkOf("b2", 2)] }
  const nics = gatewayNics(own)

  it("pass with a narrow uplink and one NIC for each bot", () => {
    expect(Object.keys(nics)).toEqual(["wan", "lan1", "lan2"])
    expect(nics.wan).toMatchObject({
      "security.acls": "dsh-exit-tokyo",
      "security.acls.default.egress.action": "drop",
      "security.acls.default.ingress.action": "drop",
    })
    expect(judgeGatewayNics(instance({ devices: nics }), own)).toEqual({ kind: "pass" })
  })

  it.each([
    ["no ACL on the uplink", { ...nics, wan: { ...nics.wan, "security.acls": "" } }],
    ["another NIC", { ...nics, eth9: DIRECT_NIC }],
    ["a bot's NIC missing", { wan: nics.wan as IncusDevice }],
  ])("are a leak with %s", (_what, devices) => {
    expect(judgeGatewayNics(instance({ devices }), own).kind).toBe("leak")
  })
})

describe("the exit address", () => {
  it("must be Mullvad's", () => {
    expect(judgeExit({ kind: "answered", ip: "198.51.100.7", mullvad: true })).toEqual({
      kind: "pass",
    })
    expect(judgeExit({ kind: "answered", ip: "198.51.100.7", mullvad: false }).kind).toBe("leak")
    expect(judgeExit({ kind: "unreachable", reason: "timeout" }).kind).toBe("outage")
  })
})

describe("the VM host's rules", () => {
  it("must be confirmed by the administrator for every network of the exit", () => {
    const own = [linkOf("a1", 1), linkOf("b2", 2)]
    expect(judgeHostRules("dshx-1,dshx-2,dshx-3", own)).toEqual({ kind: "pass" })
    expect(judgeHostRules("dshx-1", own)).toEqual({
      kind: "outage",
      problems: ["the administrator has not confirmed the VM host's rules for dshx-2"],
    })
    expect(judgeHostRules(undefined, own).kind).toBe("outage")
  })
})

describe("who a verdict stops", () => {
  const pass = { kind: "pass" } as const
  const down = { kind: "outage", problems: ["down"] } as const
  const open = { kind: "leak", problems: ["open"] } as const

  it("lets a bot stop only itself", () => {
    expect(responseTo({ exit: pass, bot: open })).toEqual({
      exit: { kind: "none" },
      bot: { kind: "hold", reason: "open" },
    })
  })

  it("quarantines an exit for its own leaks only", () => {
    expect(responseTo({ exit: open, bot: pass })).toEqual({
      exit: { kind: "quarantine", reason: "open" },
      bot: { kind: "wait", reason: "open" },
    })
  })

  it("waits when something is down", () => {
    expect(responseTo({ exit: down, bot: down })).toEqual({
      exit: { kind: "down", reason: "down" },
      bot: { kind: "wait", reason: "down" },
    })
    expect(responseTo({ exit: pass, bot: pass })).toEqual({
      exit: { kind: "none" },
      bot: { kind: "none" },
    })
  })
})

describe("the host", () => {
  it("must not answer on the exit's network", () => {
    const silent = { asked: ["10.225.2.2"], answered: [], passed: [] }
    expect(judgeHost(silent)).toEqual({ kind: "pass" })
    expect(judgeHost({ ...silent, answered: ["10.225.2.2"] }).kind).toBe("leak")
  })

  it("must not take packets either, even when it answers no ARP", () => {
    for (const way of ["input", "forward"] as const) {
      expect(judgeHost({ asked: ["10.225.2.2"], answered: [], passed: [way] }).kind).toBe("leak")
    }
  })

  it("does not pass when nothing was asked", () => {
    expect(judgeHost({ asked: [], answered: [], passed: [] }).kind).toBe("outage")
  })
})

describe("the bot's own view", () => {
  const seen = {
    exit: { kind: "answered", ip: "198.51.100.7", mullvad: true },
    ipv6: "closed",
    reached: [],
  } as const

  it("passes with the gateway's exit address and nothing else open", () => {
    expect(judgeBot(seen, "198.51.100.7")).toEqual({ kind: "pass" })
  })

  it("is a leak with another address, IPv6 or a private host", () => {
    expect(judgeBot(seen, "198.51.100.8").kind).toBe("leak")
    expect(judgeBot({ ...seen, ipv6: "open" }, "198.51.100.7").kind).toBe("leak")
    expect(judgeBot({ ...seen, reached: ["10.0.0.1:22"] }, "198.51.100.7").kind).toBe("leak")
  })

  it("is an outage when it reaches nothing", () => {
    const silent = { ...seen, exit: { kind: "unreachable", reason: "timeout" } as const }
    expect(judgeBot(silent, "198.51.100.7").kind).toBe("outage")
  })
})

describe("several verdicts", () => {
  const outage = { kind: "outage", problems: ["down"] } as const
  const leak = { kind: "leak", problems: ["open"] } as const

  it("are a leak when one is, and keep every problem of that kind", () => {
    expect(combined([{ kind: "pass" }, outage, leak])).toEqual(leak)
    expect(combined([outage, { kind: "pass" }, outage])).toEqual({
      kind: "outage",
      problems: ["down", "down"],
    })
    expect(combined([{ kind: "pass" }])).toEqual({ kind: "pass" })
  })

  it("do not pass when there are none", () => {
    expect(combined([]).kind).toBe("outage")
  })
})
