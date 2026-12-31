import { describe, expect, it } from "vitest"
import { createIncusBackend } from "../../../src/vm/host/backend/incus/backend"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../../../src/vm/host/backend/tags"
import { createExitManager, ExitUnavailable } from "../../../src/vm/host/exit/manager"
import {
  botExitNic,
  EXIT_TAG,
  GATEWAY_KEY_TAG,
  GATEWAY_LEAVING_TAG,
  relayAclOf,
} from "../../../src/vm/host/exit/nics"
import { PrivateKey } from "../../../src/vm/host/exit/private-key"
import { publicKeyOf } from "../../../src/vm/node/wireguard-key"
import { DIRECT_NIC, PRIVATE_KEY, PUBLIC_KEY, RELAY_KEY, TUNNEL_TEXT } from "./support"
import { fakeGateway } from "./support-gateway"
import { exitIncus } from "./support-incus"
import { fakeRecords, routeRecord } from "./support-records"

const OTHER_KEY = "yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk="
const OTHER_TEXT = TUNNEL_TEXT.replace(PRIVATE_KEY, OTHER_KEY)
const publicOf = (text: string) => {
  const key = PrivateKey.parse(text)
  if (key === undefined) throw new Error("not a key")
  return publicKeyOf(key)
}

function setup() {
  const gateways = new Map<string, ReturnType<typeof fakeGateway>>()
  const incus = exitIncus()
  const { records, exits, routes } = fakeRecords()
  const secrets = new Map<string, string>()
  const logs: string[] = []
  const usable: string[] = []
  const clock = { now: 1000 }
  const backend = createIncusBackend({
    incus: incus.client,
    project: "dsh-bots",
    origin: "custom",
    uploadTimeoutMs: 1,
  })
  const gatewayOf = (exitId: string) => {
    const found = gateways.get(exitId) ?? fakeGateway(publicOf)
    gateways.set(exitId, found)
    return found
  }
  const host = backend.exits
  if (host === undefined) throw new Error("no exits")
  let ids = 0
  const place = { now: "here" }
  let reachable = true
  let supported = true
  const { exits: _, ...without } = backend
  const open = () => {
    const manager = createExitManager(
      { owner: "me", image: "dsh-bot-exit" },
      {
        backend: async () => {
          if (!reachable) throw new Error("the VM host is away")
          if (!supported) return without
          return { ...backend, exits: { ...host, runner: (exitId) => gatewayOf(exitId).run } }
        },
        records,
        secretOf: (exitId) => ({
          read: async () => secrets.get(exitId),
          write: async (secret) => void secrets.set(exitId, secret),
          clear: async () => void secrets.delete(exitId),
        }),
        publicKeyOf,
        newId: () => `vpn-${++ids}`,
        sleep: async (ms) => {
          clock.now += ms
        },
        now: () => clock.now,
        place: async () => place.now,
        log: (message) => logs.push(message),
        signal: new AbortController().signal,
      },
    )
    manager.onStandingChange((exitId) => usable.push(exitId))
    return manager
  }
  const bot = (botId: string, network?: string, exitId = "vpn-1") =>
    incus.add({
      name: `dsh-bot-${botId}`,
      config: {
        [CONFIG_BOT_ID]: botId,
        [CONFIG_OWNER]: "me",
        ...(network === undefined ? {} : { [EXIT_TAG]: exitId }),
      },
      devices: { eth0: network === undefined ? DIRECT_NIC : botExitNic(network) },
    })
  const uses = (botId: string, exitId = "vpn-1") =>
    routes.set(botId, routeRecord({ kind: "exit", exitId }))
  return {
    manager: open(),
    open,
    incus,
    records,
    exits,
    routes,
    secrets,
    logs,
    usable,
    clock,
    gatewayOf,
    bot,
    uses,
    place,
    unsupported: () => {
      supported = false
    },
    away: (value: boolean) => {
      reachable = !value
    },
  }
}

const live = () => new AbortController().signal

async function withExit() {
  const s = setup()
  await s.manager.add({ label: "Tokyo", config: TUNNEL_TEXT })
  await s.manager.check()
  return s
}

async function withBot(botId = "a1") {
  const s = await withExit()
  s.uses(botId)
  s.bot(botId)
  await s.manager.reserve("vpn-1", botId, live())
  const address = await s.manager.open("vpn-1", live())
  return { ...s, address }
}

describe("adding an exit", () => {
  it("keeps the key in the secret store only, and starts nothing", async () => {
    const { manager, exits, secrets, incus } = await withExit()
    expect(exits.get("vpn-1")).toMatchObject({ label: "Tokyo", publicKey: PUBLIC_KEY, links: [] })
    expect(secrets.get("vpn-1")).toBe(PRIVATE_KEY)
    expect(JSON.stringify([...exits])).not.toContain(PRIVATE_KEY)
    expect(incus.log).toEqual([])
    expect(manager.state("vpn-1")).toEqual({ kind: "absent" })
  })

  it("refuses the same key twice and a file it cannot use, and stores nothing of them", async () => {
    const { manager, exits, secrets } = await withExit()
    await expect(manager.add({ label: "Again", config: TUNNEL_TEXT })).rejects.toThrow(/key/)
    await expect(
      manager.add({ label: "Hook", config: `${TUNNEL_TEXT}PostUp = sh\n` }),
    ).rejects.toThrow(/commands/)
    expect([...exits.keys()]).toEqual(["vpn-1"])
    expect([...secrets.keys()]).toEqual(["vpn-1"])
  })

  it("keeps no key when the record cannot be stored", async () => {
    const s = setup()
    s.records.addExit = async () => {
      throw new Error("full")
    }
    await expect(s.manager.add({ label: "Tokyo", config: TUNNEL_TEXT })).rejects.toThrow("full")
    expect(s.secrets.size).toBe(0)
  })

  it("refuses while the VM host cannot be read", async () => {
    const s = setup()
    s.away(true)
    await expect(s.manager.add({ label: "Tokyo", config: TUNNEL_TEXT })).rejects.toThrow("away")
    expect(s.secrets.size).toBe(0)
  })
})

describe("what the VM host supports", () => {
  it("counts its networks and names those without confirmed rules", async () => {
    const { manager, incus } = await withBot()
    incus.project["user.dsh-bots.exit-rules"] = "dshx-1"
    await manager.check()
    expect(manager.support()).toEqual({
      kind: "ready",
      networks: { total: 3, free: 2 },
      unconfirmed: ["dshx-2", "dshx-3"],
      imageMissing: false,
    })
  })

  it("is unavailable, not unsupported, while the VM host is away", async () => {
    const { manager, away } = await withExit()
    away(true)
    await manager.check()
    expect(manager.support()).toMatchObject({ kind: "unavailable" })
  })
})

describe("opening an exit for its bots", () => {
  it("makes the gateway, gives it the key and lets the bot through", async () => {
    const { manager, address, incus, gatewayOf, exits } = await withBot()
    expect(address).toBe("198.51.100.7")
    expect(exits.get("vpn-1")?.links).toEqual([{ botId: "a1", network: "dshx-1", slot: 1 }])
    expect(incus.required("dsh-exit-vpn-1").status).toBe("Running")
    expect(incus.required("dsh-exit-vpn-1").devices.wan?.["security.acls"]).toBe(
      relayAclOf("vpn-1"),
    )
    expect(gatewayOf("vpn-1").status()).toMatchObject({
      state: "open",
      publicKey: PUBLIC_KEY,
      links: [{ slot: 1, botMac: incus.required("dsh-bot-a1").config["volatile.eth0.hwaddr"] }],
    })
    expect(manager.state("vpn-1")).toMatchObject({ kind: "up", address: "198.51.100.7" })
    expect(JSON.stringify([...incus.instances])).not.toContain(PRIVATE_KEY)
  })

  it("lets bots that come together through with one change", async () => {
    const s = await withExit()
    for (const botId of ["a1", "b2", "c3"]) {
      s.uses(botId)
      s.bot(botId)
      await s.manager.reserve("vpn-1", botId, live())
    }
    await Promise.all(["a1", "b2", "c3"].map(() => s.manager.open("vpn-1", live())))
    const changes = s
      .gatewayOf("vpn-1")
      .calls.filter((call) => call === "apply" || call === "links")
    expect(changes).toEqual(["apply"])
    const status = s.gatewayOf("vpn-1").status()
    expect(status.state === "open" ? status.links.map((link) => link.slot) : []).toEqual([1, 2, 3])
  })

  it("adds a bot to a running gateway without the key", async () => {
    const s = await withBot()
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    s.gatewayOf("vpn-1").calls.length = 0
    await s.manager.open("vpn-1", live())
    expect(s.gatewayOf("vpn-1").calls).toContain("links")
    expect(s.gatewayOf("vpn-1").calls).not.toContain("apply")
  })

  it("restarts the gateway when it cannot take a NIC while it runs", async () => {
    const s = await withBot()
    const update = s.incus.client.update.bind(s.incus.client)
    s.incus.client.update = async (name, change) => {
      if (s.incus.required(name).status === "Running") throw new Error("no free PCI slot")
      await update(name, change)
      s.gatewayOf("vpn-1").set({ state: "locked", rules: "lock" })
    }
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    await s.manager.open("vpn-1", live())
    expect(s.incus.log.slice(-3)).toEqual([
      "stop dsh-exit-vpn-1",
      "update dsh-exit-vpn-1",
      "start dsh-exit-vpn-1",
    ])
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open" })
  })

  it("gives the key again after DSH restarted", async () => {
    const s = await withBot()
    const later = s.open()
    s.gatewayOf("vpn-1").calls.length = 0
    expect(await later.open("vpn-1", live())).toBe("198.51.100.7")
    expect(s.gatewayOf("vpn-1").calls).toContain("apply")
  })

  it("does not use an exit whose networks have no confirmed rules", async () => {
    const s = await withExit()
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    s.uses("a1")
    s.bot("a1")
    await s.manager.reserve("vpn-1", "a1", live())
    await expect(s.manager.open("vpn-1", live())).rejects.toThrow(/not confirmed/)
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    expect(s.incus.instances.has("dsh-exit-vpn-1")).toBe(false)
  })

  it("does not send a key that is not the exit's", async () => {
    const s = await withExit()
    s.secrets.set("vpn-1", OTHER_KEY)
    s.uses("a1")
    s.bot("a1")
    await s.manager.reserve("vpn-1", "a1", live())
    const error = await s.manager.open("vpn-1", live()).catch((failure: Error) => failure)
    expect(String(error)).toMatch(/replace the key/)
    expect(String(error)).not.toContain(OTHER_KEY)
    expect(s.gatewayOf("vpn-1").bodies.join()).not.toContain(OTHER_KEY)
  })

  it("does not give a bot a network a foreign VM is on", async () => {
    const s = await withExit()
    s.uses("a1")
    s.incus.add({ name: "theirs", devices: { eth0: botExitNic("dshx-1") } })
    await s.manager.reserve("vpn-1", "a1", live())
    expect(s.exits.get("vpn-1")?.links[0]?.network).toBe("dshx-2")
    s.incus.add({ name: "late", devices: { eth0: botExitNic("dshx-2") } })
    await expect(s.manager.reserve("vpn-1", "a1", live())).rejects.toThrow(/dshx-2/)
  })

  it("does not use a network of an earlier VM host", async () => {
    const s = await withBot()
    s.incus.project["user.dsh-bots.exit-networks"] = "other-1"
    await expect(s.manager.reserve("vpn-1", "a1", live())).rejects.toThrow(/dshx-1/)
  })
})

describe("an exit that stops working", () => {
  it("is down while it has no handshake, tells its bots, and comes back", async () => {
    const s = await withBot()
    s.usable.length = 0
    s.gatewayOf("vpn-1").answers.handshakeAgeS = 900
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
    s.gatewayOf("vpn-1").answers.handshakeAgeS = 1
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(s.usable).toEqual(["vpn-1", "vpn-1"])
  })

  it("is opened again after its gateway restarted", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").set({ state: "locked", rules: "lock" })
    await s.manager.check()
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open" })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it.each([
    [
      "its rules changed",
      (s: Awaited<ReturnType<typeof withBot>>) => {
        const status = s.gatewayOf("vpn-1").status()
        if (status.state === "open") s.gatewayOf("vpn-1").set({ ...status, rules: "accept all" })
      },
    ],
    [
      "it is broken",
      (s: Awaited<ReturnType<typeof withBot>>) =>
        s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" }),
    ],
    [
      "it does not leave through Mullvad",
      (s: Awaited<ReturnType<typeof withBot>>) => {
        s.gatewayOf("vpn-1").answers.exit = { kind: "answered", ip: "203.0.113.5", mullvad: false }
      },
    ],
    [
      "someone changed its NICs",
      (s: Awaited<ReturnType<typeof withBot>>) => {
        const vm = s.incus.required("dsh-exit-vpn-1")
        const { "security.acls": _, ...wan } = vm.devices.wan ?? {}
        s.incus.add({ ...vm, devices: { ...vm.devices, wan } })
      },
    ],
  ])("is locked and stays in quarantine when %s", async (_what, change) => {
    const s = await withBot()
    s.usable.length = 0
    change(s)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    expect(s.exits.get("vpn-1")?.quarantine).not.toBeNull()
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.usable).toEqual(["vpn-1"])
    const later = s.open()
    expect(later.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    const error = await later.open("vpn-1", live()).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(ExitUnavailable)
    expect(error).toMatchObject({ kind: "quarantined" })
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
  })

  it("asks the VM host again after an hour, and when a network was added", async () => {
    const s = await withBot()
    const asked = () => s.gatewayOf("vpn-1").calls.filter((call) => call === "probe-host").length
    expect(asked()).toBe(1)
    await s.manager.check()
    expect(asked()).toBe(1)
    s.clock.now += 3_600_001
    s.gatewayOf("vpn-1").answers.host = { asked: [], answered: [], passed: ["forward"] }
    await s.manager.check()
    expect(asked()).toBe(2)
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
  })

  it("stops the gateway when it cannot be locked", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.exit = { kind: "answered", ip: "203.0.113.5", mullvad: false }
    s.gatewayOf("vpn-1").answers.fails.add("lock")
    await s.manager.check()
    expect(s.incus.required("dsh-exit-vpn-1").status).toBe("Stopped")
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
  })

  it("tells its bots about a quarantine also when it was down before", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.handshakeAgeS = 900
    await s.manager.check()
    s.usable.length = 0
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    expect(s.usable).toEqual(["vpn-1"])
  })

  it("stores the quarantine without waiting for the lock", async () => {
    const s = await withBot()
    let storedAtLock: unknown
    s.gatewayOf("vpn-1").onCall("lock", async () => {
      await new Promise((resolve) => setImmediate(resolve))
      storedAtLock = s.exits.get("vpn-1")?.quarantine
    })
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    expect(storedAtLock).toMatchObject({ reason: expect.stringContaining("half open") })
  })

  it("is locked even when the quarantine cannot be stored", async () => {
    const s = await withBot()
    const { changeExit } = s.records
    s.records.changeExit = async () => {
      throw new Error("the disk is full")
    }
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    for (let round = 0; round < 2; round++) {
      await s.manager.check()
      expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
      expect(s.manager.state("vpn-1")).toMatchObject({ kind: "quarantined" })
    }
    s.records.changeExit = changeExit
    await s.manager.check()
    expect(s.exits.get("vpn-1")?.quarantine).not.toBeNull()
  })

  it("is locked when the administrator takes back the confirmation of its rules", async () => {
    const s = await withBot()
    s.incus.project["user.dsh-bots.exit-rules"] = ""
    await s.manager.check()
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
  })

  it("does not stop the other exits when its key is lost", async () => {
    const s = await withBot()
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    s.secrets.set("vpn-1", OTHER_KEY)
    const vm = s.incus.required("dsh-exit-vpn-1")
    s.incus.add({ ...vm, config: { ...vm.config, [GATEWAY_KEY_TAG]: RELAY_KEY } })
    await s.manager.check()
    expect(s.manager.support()).toMatchObject({ kind: "ready" })
  })

  it("is used again only after its owner clears it", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    s.usable.length = 0
    await s.manager.clear("vpn-1")
    expect(s.exits.get("vpn-1")?.quarantine).toBeNull()
    expect(s.usable).toEqual(["vpn-1"])
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })
})

describe("one VM that does not match the records", () => {
  const withStray = async () => {
    const s = await withBot()
    s.bot("zz", "dshx-3", "lost")
    return s
  }

  it("does not stop a bot that already has its network", async () => {
    const s = await withStray()
    await s.manager.reserve("vpn-1", "a1", live())
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })

  it("still stops new networks from being given away", async () => {
    const s = await withStray()
    await expect(s.manager.reserve("vpn-1", "b2", live())).rejects.toThrow(/do not match/)
  })
})

describe("leaving a VM host", () => {
  const HOME = { place: "here", url: "https://old:8443" }

  it("locks the gateways there before the next host is used", async () => {
    const s = await withBot()
    await s.manager.leave(HOME)
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    await expect(s.manager.open("vpn-1", live())).rejects.toThrow()
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.exits.get("vpn-1")?.abandoned).toEqual([])
    s.manager.rehome()
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })

  it("remembers a gateway it could not lock, and does not use its key until told", async () => {
    const s = await withBot()
    s.away(true)
    await s.manager.leave(HOME)
    expect(s.exits.get("vpn-1")?.abandoned).toEqual([{ ...HOME, at: expect.any(Number) }])
    s.away(false)
    s.place.now = "there"
    s.manager.rehome()
    await expect(s.manager.open("vpn-1", live())).rejects.toThrow(/https:\/\/old:8443/)
    await s.manager.forgetAbandoned("vpn-1")
    expect(s.exits.get("vpn-1")?.abandoned).toEqual([])
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })

  it("forgets it on its own when it is back on that host", async () => {
    const s = await withBot()
    s.away(true)
    await s.manager.leave(HOME)
    s.away(false)
    s.manager.rehome()
    await s.manager.check()
    expect(s.exits.get("vpn-1")?.abandoned).toEqual([])
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
  })
})

describe("a bot that leaves an exit", () => {
  it("keeps its network until its VM has left it", async () => {
    const s = await withExit()
    s.uses("a1")
    s.bot("a1", "dshx-1")
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      links: [{ botId: "a1", network: "dshx-1", slot: 1 }],
    }))
    await s.manager.open("vpn-1", live())
    s.routes.set("a1", routeRecord({ kind: "direct" }, "vpn-1"))
    await s.manager.tidy()
    expect(s.exits.get("vpn-1")?.links).toHaveLength(1)
    s.bot("a1")
    await s.manager.tidy()
    expect(s.exits.get("vpn-1")?.links).toEqual([])
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    expect(s.manager.state("vpn-1")).toEqual({ kind: "absent" })
  })
})

describe("replacing the key", () => {
  it("locks, stores the new key and opens with it", async () => {
    const s = await withBot()
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    expect(s.exits.get("vpn-1")?.publicKey).toBe(publicOf(OTHER_KEY))
    expect(s.secrets.get("vpn-1")).toBe(OTHER_KEY)
    expect(s.incus.required("dsh-exit-vpn-1").config[GATEWAY_KEY_TAG]).toBe(publicOf(OTHER_KEY))
    await s.manager.open("vpn-1", live())
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ publicKey: publicOf(OTHER_KEY) })
  })

  it("refuses the key of another exit", async () => {
    const s = await withExit()
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    await expect(s.manager.replaceKey("vpn-1", OTHER_TEXT)).rejects.toThrow(/key/)
    expect(s.secrets.get("vpn-1")).toBe(PRIVATE_KEY)
  })

  it("finishes a replacement that stopped before the gateway was tagged", async () => {
    const s = await withBot()
    s.secrets.set("vpn-1", OTHER_KEY)
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      publicKey: publicOf(OTHER_KEY),
    }))
    const later = s.open()
    s.uses("b2")
    s.bot("b2")
    await later.reserve("vpn-1", "b2", live())
    await later.open("vpn-1", live())
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ publicKey: publicOf(OTHER_KEY) })
  })
})

describe("removing an exit", () => {
  it("removes the record, the gateway and the key", async () => {
    const s = await withBot()
    s.routes.set("a1", routeRecord({ kind: "direct" }, "vpn-1"))
    await s.manager.remove("vpn-1")
    expect(s.exits.size).toBe(0)
    expect(s.secrets.size).toBe(0)
    expect(s.incus.instances.has("dsh-exit-vpn-1")).toBe(false)
  })

  it("is refused while a bot uses it, and changes nothing", async () => {
    const s = await withBot()
    await expect(s.manager.remove("vpn-1")).rejects.toThrow(/a1/)
    expect(s.secrets.size).toBe(1)
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })

  it("is taken back when the record cannot be removed", async () => {
    const s = await withBot()
    s.routes.set("a1", routeRecord({ kind: "direct" }, "vpn-1"))
    s.bot("a1")
    s.records.removeExit = async () => {
      throw new Error("the disk is full")
    }
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    s.uses("b2")
    s.bot("b2")
    await s.manager.reserve("vpn-1", "b2", live())
    await s.manager.open("vpn-1", live())
    await expect(s.manager.remove("vpn-1")).rejects.toThrow("the disk is full")
    expect(s.incus.required("dsh-exit-vpn-1").config[GATEWAY_LEAVING_TAG]).toBe("")
  })

  it("works on a VM host that cannot have exits", async () => {
    const s = await withExit()
    s.unsupported()
    await s.manager.remove("vpn-1")
    expect(s.exits.size).toBe(0)
    expect(s.secrets.size).toBe(0)
    await s.manager.check()
    expect(s.manager.support()).toEqual({ kind: "unsupported" })
  })

  it("is finished later when DSH stopped half-way, but a lost record deletes nothing", async () => {
    const s = await withBot()
    s.routes.delete("a1")
    s.incus.client.destroy = async () => {
      throw new Error("stopped")
    }
    await expect(s.manager.remove("vpn-1")).rejects.toThrow("stopped")
    s.incus.client.destroy = async (name) => void s.incus.instances.delete(name)
    await s.open().check()
    expect(s.incus.instances.has("dsh-exit-vpn-1")).toBe(false)

    const lost = await withBot()
    lost.exits.clear()
    await lost.open().check()
    expect(lost.incus.instances.has("dsh-exit-vpn-1")).toBe(true)
  })
})

it("knows a key only by its public half", () => {
  expect(publicOf(PRIVATE_KEY)).toBe(PUBLIC_KEY)
  expect(RELAY_KEY).not.toBe(PUBLIC_KEY)
})

it("says which exit a bot's VM is on, and fails when it cannot be read", async () => {
  const s = await withExit()
  expect(await s.manager.heldExit("dsh-bot-a1")).toBeNull()
  s.bot("a1", "dshx-1")
  expect(await s.manager.heldExit("dsh-bot-a1")).toBe("vpn-1")
  s.away(true)
  await expect(s.manager.heldExit("dsh-bot-a1")).rejects.toThrow("away")
})
