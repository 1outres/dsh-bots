import { describe, expect, it } from "vitest"
import type { ConnectionRecord } from "../src/host/connections/domain"
import { createConnectionForget } from "../src/host/connections/forget"
import { credentialSetup } from "./credential-support"

const other: ConnectionRecord = {
  id: "conn-other",
  provider: "other",
  services: ["notes"],
  label: "Other",
  account: { subject: "someone" },
  authority: { kind: "credential", server: "https://other.example", parameters: {} },
  status: "active",
  createdAt: 1,
  authorizedAt: 1,
}

const managed: ConnectionRecord = {
  id: "conn-managed",
  provider: "proton",
  services: ["proton"],
  label: "Proton",
  account: { subject: "mail@example.com" },
  authority: { kind: "managed", reference: {} },
  status: "active",
  createdAt: 1,
  authorizedAt: 1,
}

async function forgetSetup() {
  const setup = await credentialSetup()
  const forget = createConnectionForget({
    store: setup.connectionStore,
    credentialRecords: setup.credentialRecords,
    secretRecords: setup.secretRecords,
    tokens: setup.connectionTokens,
    vault: setup.vault,
    senders: { forget: (connectionId) => setup.senderStore.forget(connectionId) },
  })
  return { setup, forget }
}

describe("forgetting the connections of a provider", () => {
  it("removes every connection of the provider, its keys and its sender policy", async () => {
    const { setup, forget } = await forgetSetup()
    setup.server.keys.set("key-bob1", { team: "t1", id: "u2", name: "Bob" })
    const first = await setup.connect()
    const second = await setup.connect({ values: { "api-key": "key-bob1" }, label: "Second" })
    await setup.connectionStore.put(other)
    expect(setup.connectionStore.list()).toHaveLength(3)
    expect(setup.credentials.records.size).toBe(2)
    expect(setup.senderStore.policy(first.id)).toBeDefined()
    await forget.provider("notes")
    expect(setup.connectionStore.list().map((record) => record.id)).toEqual(["conn-other"])
    expect(setup.credentials.records.size).toBe(0)
    expect(setup.senderStore.policy(first.id)).toBeUndefined()
    expect(setup.senderStore.policy(second.id)).toBeUndefined()
  })

  it("refuses a provider whose accounts live with it, before it removes anything", async () => {
    const { setup, forget } = await forgetSetup()
    const kept = await setup.connect()
    await setup.connectionStore.put(managed)
    await expect(forget.provider("proton")).rejects.toThrow(/lives with proton/)
    expect(setup.connectionStore.get(managed.id)).toBeDefined()
    expect(setup.connectionStore.get(kept.id)).toBeDefined()
    expect(setup.credentials.records.size).toBe(1)
  })

  it("does nothing for a provider that has no connections", async () => {
    const { setup, forget } = await forgetSetup()
    await forget.provider("nobody")
    expect(setup.connectionStore.list()).toEqual([])
  })
})
