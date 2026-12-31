import { describe, expect, it } from "vitest"
import { GATEWAY_KEY_TAG } from "../../../src/vm/host/exit/nics"
import { PRIVATE_KEY, PUBLIC_KEY, TUNNEL_TEXT } from "./support"
import { live, OTHER_KEY, OTHER_TEXT, publicOf, slotOf, withBot, withExit } from "./support-manager"

const NEW_PUBLIC = publicOf(OTHER_KEY)
const NEW_RELAY = OTHER_TEXT.replace("192.0.2.1:51820", "192.0.2.9:51820")
type World = Awaited<ReturnType<typeof withBot>>
const recordOf = (s: World) => {
  const record = s.exits.get("vpn-1")
  if (record === undefined) throw new Error("no exit")
  return record
}
const tagOf = (s: World) => s.incus.required("dsh-exit-vpn-1").config[GATEWAY_KEY_TAG]
const everything = (s: World) =>
  JSON.stringify([[...s.exits], [...s.incus.instances], s.logs, s.incus.log])

describe("a new key that works", () => {
  it("takes over after it passed, and the old one waits to be removed at Mullvad", async () => {
    const s = await withBot()
    s.usable.length = 0
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: NEW_PUBLIC,
      retired: [{ publicKey: PUBLIC_KEY, at: expect.any(Number) }],
    })
    expect(recordOf(s)).not.toHaveProperty("rotation")
    expect([...s.secrets]).toEqual([[slotOf(OTHER_KEY), OTHER_KEY]])
    expect(tagOf(s)).toBe(NEW_PUBLIC)
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open", publicKey: NEW_PUBLIC })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(s.usable.at(-1)).toBe("vpn-1")
    expect(everything(s)).not.toContain(OTHER_KEY)
    await s.manager.forgetRetired("vpn-1", PUBLIC_KEY)
    expect(recordOf(s).retired).toEqual([])
  })

  it("is not the exit's key before it passed", async () => {
    const s = await withBot()
    const seen: unknown[] = []
    s.gatewayOf("vpn-1").onCall("probe-exit", async () => {
      seen.push([recordOf(s).publicKey, recordOf(s).rotation?.publicKey, s.secrets.size])
    })
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(seen[0]).toEqual([PUBLIC_KEY, NEW_PUBLIC, 2])
  })

  it("waits untested while no bot uses the exit", async () => {
    const s = await withExit()
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(s.exits.get("vpn-1")).toMatchObject({ publicKey: NEW_PUBLIC })
    expect(s.incus.instances.size).toBe(0)
  })

  it("does not open an exit in quarantine", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").set({ state: "broken", rules: "?", reason: "half open" })
    await s.manager.check()
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: NEW_PUBLIC,
      quarantine: { reason: expect.any(String) },
    })
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    await s.manager.clear("vpn-1")
    expect(await s.manager.open("vpn-1", live())).toBe("198.51.100.7")
  })

  it("may be the same key with another VPN server", async () => {
    const s = await withBot()
    await s.manager.replaceKey("vpn-1", TUNNEL_TEXT.replace("192.0.2.1:51820", "192.0.2.9:51820"))
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({ publicKey: PUBLIC_KEY, relay: { address: "192.0.2.9" } })
    expect(recordOf(s).retired ?? []).toEqual([])
    expect([...s.secrets.keys()]).toEqual([slotOf(PRIVATE_KEY)])
  })

  it("ends the wait for a gateway that was left on another VM host", async () => {
    const s = await withBot()
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      abandoned: [{ place: "there", url: "https://old", at: 1 }],
    }))
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(recordOf(s).abandoned).toEqual([])
  })
})

describe("a new key that does not work", () => {
  const failing = async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.deadKeys.add(NEW_PUBLIC)
    await s.manager.replaceKey("vpn-1", NEW_RELAY)
    await s.manager.check()
    return s
  }

  it("gives way to the earlier key, and says why", async () => {
    const s = await failing()
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      relay: { address: "192.0.2.1" },
      rotation: { publicKey: NEW_PUBLIC, failure: expect.stringContaining("handshake") },
    })
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ state: "open", publicKey: PUBLIC_KEY })
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "up" })
    expect(tagOf(s)).toBe(PUBLIC_KEY)
    expect(everything(s)).not.toContain(OTHER_KEY)
  })

  it("names both VPN servers in the ACL command, so that the next try can pass", async () => {
    const s = await failing()
    expect(s.manager.setupCommand("vpn-1")).toMatch(/192\.0\.2\.1:51820 192\.0\.2\.9:51820$/)
    s.gatewayOf("vpn-1").answers.deadKeys.clear()
    await s.manager.retryKey("vpn-1")
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({ publicKey: NEW_PUBLIC, relay: { address: "192.0.2.9" } })
    expect(s.manager.setupCommand("vpn-1")).toMatch(/ 192\.0\.2\.9:51820$/)
  })

  it("is not tried again on its own, and its key goes when the owner drops it", async () => {
    const s = await failing()
    s.gatewayOf("vpn-1").answers.deadKeys.clear()
    await s.manager.check()
    expect(recordOf(s).publicKey).toBe(PUBLIC_KEY)
    await s.manager.cancelKey("vpn-1")
    expect(recordOf(s)).not.toHaveProperty("rotation")
    expect([...s.secrets.keys()]).toEqual([slotOf(PRIVATE_KEY)])
    await expect(s.manager.cancelKey("vpn-1")).rejects.toThrow(/no new key/)
    await expect(s.manager.retryKey("vpn-1")).rejects.toThrow(/no new key/)
  })

  it("gives way also when the gateway cannot take it", async () => {
    const s = await withBot()
    const { answers } = s.gatewayOf("vpn-1")
    answers.fails.add("apply")
    s.gatewayOf("vpn-1").onCall("lock", async () => {
      if (recordOf(s).rotation?.failure != null) answers.fails.delete("apply")
    })
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      rotation: { failure: expect.stringContaining("apply failed") },
    })
    expect(s.gatewayOf("vpn-1").status()).toMatchObject({ publicKey: PUBLIC_KEY })
  })

  it("puts the exit in quarantine when it leaks, with the earlier key kept", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.leakingKeys.add(NEW_PUBLIC)
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      quarantine: { reason: expect.stringContaining("Mullvad") },
      rotation: { failure: expect.stringContaining("Mullvad") },
    })
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
  })

  it("is not taken untested by a retry while the exit is in quarantine", async () => {
    const s = await withBot()
    const gateway = s.gatewayOf("vpn-1")
    gateway.answers.leakingKeys.add(NEW_PUBLIC)
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    gateway.calls.length = 0
    await expect(s.manager.retryKey("vpn-1")).rejects.toThrow(/quarantine/)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      rotation: { publicKey: NEW_PUBLIC, failure: expect.stringContaining("Mullvad") },
    })
    expect(s.secrets.get(slotOf(PRIVATE_KEY))).toBe(PRIVATE_KEY)
    expect(gateway.calls).not.toContain("apply")
    await s.manager.clear("vpn-1")
    await s.manager.retryKey("vpn-1")
    await s.manager.check()
    expect(gateway.calls).toContain("apply")
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      quarantine: { at: expect.any(Number) },
    })
  })

  it("is never in quarantine without its failure, also when the first write fails", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.leakingKeys.add(NEW_PUBLIC)
    const { changeExit } = s.records
    let failing = true
    s.records.changeExit = async (exitId, change) => {
      const next = change(recordOf(s))
      if (next.quarantine !== null) expect(next.rotation?.failure).toContain("Mullvad")
      const verdict = next.quarantine !== null || typeof next.rotation?.failure === "string"
      if (failing && verdict) throw new Error("the disk is full")
      return changeExit(exitId, () => next)
    }
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(s.gatewayOf("vpn-1").status().state).toBe("locked")
    failing = false
    await s.manager.check()
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({
      publicKey: PUBLIC_KEY,
      quarantine: { reason: expect.stringContaining("Mullvad") },
      rotation: { failure: expect.stringContaining("Mullvad") },
    })
  })

  it("leaves the exit down when the earlier key does not work either", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.deadKeys.add(NEW_PUBLIC).add(PUBLIC_KEY)
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(s.manager.state("vpn-1")).toMatchObject({ kind: "down" })
    expect(recordOf(s).publicKey).toBe(PUBLIC_KEY)
  })
})

describe("a key that is refused at once", () => {
  it("is one another exit has, uses for a try, or this exit has already", async () => {
    const s = await withBot()
    await expect(s.manager.replaceKey("vpn-1", TUNNEL_TEXT)).rejects.toThrow(/already/)
    await s.manager.add({ label: "Osaka", config: OTHER_TEXT })
    await expect(s.manager.replaceKey("vpn-1", OTHER_TEXT)).rejects.toThrow(/key/)
    expect(recordOf(s)).not.toHaveProperty("rotation")
    await s.manager.remove("vpn-2")
    s.gatewayOf("vpn-1").answers.deadKeys.add(NEW_PUBLIC)
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    await expect(s.manager.add({ label: "Osaka", config: OTHER_TEXT })).rejects.toThrow(/key/)
  })

  it("is one that comes while another is being checked", async () => {
    const s = await withBot()
    let second: Promise<unknown> = Promise.resolve()
    s.gatewayOf("vpn-1").onCall("apply", async () => {
      second = s.manager.replaceKey("vpn-1", NEW_RELAY).catch((error: unknown) => error)
      await second
    })
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(String(await second)).toMatch(/being checked/)
    expect(recordOf(s).relay.address).toBe("192.0.2.1")
  })

  it("brings a lost key back when it is the exit's own", async () => {
    const s = await withBot()
    s.secrets.clear()
    const later = s.open()
    await later.check()
    expect(later.state("vpn-1")).toMatchObject({ kind: "down" })
    await later.replaceKey("vpn-1", TUNNEL_TEXT)
    await later.check()
    expect(later.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it("leaves nothing behind when its record cannot be stored", async () => {
    const s = await withBot()
    s.records.changeExit = async () => {
      throw new Error("the disk is full")
    }
    await expect(s.manager.replaceKey("vpn-1", OTHER_TEXT)).rejects.toThrow("the disk is full")
    expect([...s.secrets.keys()]).toEqual([slotOf(PRIVATE_KEY)])
  })
})

describe("DSH that stops while a key changes", () => {
  it("goes on with the new key after the next start", async () => {
    const s = await withBot()
    s.gatewayOf("vpn-1").answers.reachable = false
    s.away(true)
    await expect(s.manager.replaceKey("vpn-1", OTHER_TEXT)).rejects.toThrow("away")
    s.away(false)
    s.gatewayOf("vpn-1").answers.reachable = true
    await s.records.changeExit("vpn-1", (record) => ({
      ...record,
      rotation: {
        publicKey: NEW_PUBLIC,
        address: record.address,
        relay: record.relay,
        at: 1,
        failure: null,
      },
    }))
    s.secrets.set(slotOf(OTHER_KEY), OTHER_KEY)
    s.away(true)
    const later = s.open()
    await later.check()
    expect(recordOf(s).rotation?.failure).toBeNull()
    s.away(false)
    await later.check()
    expect(recordOf(s)).toMatchObject({ publicKey: NEW_PUBLIC })
    expect(later.state("vpn-1")).toMatchObject({ kind: "up" })
  })

  it("does not lose a key when the last write fails, and ends it on the next check", async () => {
    const s = await withBot()
    const { changeExit } = s.records
    s.records.changeExit = async (exitId, change) => {
      const next = change(recordOf(s))
      if (next.publicKey === NEW_PUBLIC) throw new Error("the disk is full")
      return changeExit(exitId, () => next)
    }
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    expect(recordOf(s)).toMatchObject({ publicKey: PUBLIC_KEY, rotation: { failure: null } })
    expect(s.secrets.size).toBe(2)
    s.records.changeExit = changeExit
    await s.open().check()
    expect(recordOf(s)).toMatchObject({ publicKey: NEW_PUBLIC })
    expect([...s.secrets.keys()]).toEqual([slotOf(OTHER_KEY)])
  })

  it("clears an old key it could not clear, and tags the gateway", async () => {
    const s = await withBot()
    await s.manager.replaceKey("vpn-1", OTHER_TEXT)
    await s.manager.check()
    s.secrets.set(slotOf(PRIVATE_KEY), PRIVATE_KEY)
    const vm = s.incus.required("dsh-exit-vpn-1")
    s.incus.add({ ...vm, config: { ...vm.config, [GATEWAY_KEY_TAG]: PUBLIC_KEY } })
    await s.open().check()
    expect([...s.secrets.keys()]).toEqual([slotOf(OTHER_KEY)])
    expect(tagOf(s)).toBe(NEW_PUBLIC)
  })
})
