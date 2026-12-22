import { describe, expect, it } from "vitest"
import type { BotConnectionProvider, BotConnector } from "../src/contract"
import { providerProblem } from "../src/host/connections/providers"
import { createConnectorCatalog } from "../src/host/connectors/catalog"
import { botSubject, workspaceSubject } from "../src/shared/connectors"
import { OWNER } from "./connections-support"
import { settle } from "./connectors-support"
import { call, fakeBridge, managedSetup, protonMail, SIGN_IN, VERIFY } from "./managed-support"

describe("managed sign-in", () => {
  it("walks the provider's steps, retries a wrong code, and keeps the secrets out of every view", async () => {
    const setup = managedSetup()
    await expect(
      setup.panel.begin({ kind: "viewer" }, { provider: "proton", services: ["pmail"] }),
    ).rejects.toThrow("only the owner")
    const begun = await setup.panel.begin(OWNER, {
      provider: "proton",
      services: ["pmail"],
      subject: botSubject("b1"),
      label: "Work mail",
    })
    expect(begun.state).toEqual({ kind: "step", stepId: "signin" })
    expect(setup.attemptOf(begun.id)).toMatchObject({ live: true, step: SIGN_IN })
    expect(() => setup.panel.attempt({ kind: "viewer" }, begun.id)).toThrow("only the owner")
    expect(JSON.stringify(setup.panel.snapshot())).not.toContain("password")
    await expect(
      setup.panel.submit(OWNER, begun.id, "code", { values: { code: "1" } }),
    ).rejects.toThrow("not the current one")
    await expect(
      setup.panel.submit(OWNER, begun.id, "signin", {
        values: { username: "ann@proton.test", password: "hunter2", otp: "1" },
      }),
    ).rejects.toThrow('"otp" is not a field of this step')
    await expect(
      setup.panel.submit(OWNER, begun.id, "signin", { values: { username: "ann@proton.test" } }),
    ).rejects.toThrow('the field "password" is required')
    await expect(
      setup.panel.submit(OWNER, begun.id, "signin", {
        values: { username: "ann@proton.test", password: "x".repeat(1025) },
      }),
    ).rejects.toThrow("longer than 1024")
    await expect(
      setup.panel.submit(OWNER, begun.id, "signin", {
        values: { username: "ann@proton.test", password: "hunter2" },
        extra: true,
      }),
    ).rejects.toThrow('"extra" is not part of an answer')
    const wrong = await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "ann@proton.test", password: "nope" },
    })
    expect(wrong.state).toEqual({ kind: "step", stepId: "signin" })
    expect(setup.attemptOf(begun.id)).toMatchObject({ problem: { en: "Wrong password" } })
    await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "ann@proton.test", password: "hunter2" },
    })
    expect(setup.attemptOf(begun.id)).toMatchObject({ live: true, step: VERIFY })
    expect(setup.attemptOf(begun.id)).not.toHaveProperty("problem")
    await setup.panel.submit(OWNER, begun.id, "verify", { values: {} })
    const retry = await setup.panel.submit(OWNER, begun.id, "code", { values: { code: "000000" } })
    expect(retry.state).toEqual({ kind: "step", stepId: "code" })
    expect(setup.attemptOf(begun.id)).toMatchObject({ problem: { en: "Wrong code" } })
    const done = await setup.panel.submit(OWNER, begun.id, "code", { values: { code: "123456" } })
    expect(done.state).toMatchObject({ kind: "connected" })
    const [record] = setup.connectionStore.list()
    expect(record).toMatchObject({
      provider: "proton",
      label: "Work mail",
      services: ["pmail"],
      account: { subject: "user-ann", email: "ann@proton.test" },
      authority: { kind: "managed", reference: { bridgeUserId: "b-user-ann" } },
      status: "active",
    })
    expect(setup.connectionStore.isAssigned(botSubject("b1"), record?.id ?? "")).toBe(true)
    expect(setup.senderStore.policy(record?.id ?? "")).toMatchObject({ unknown: "ask" })
    expect(setup.bridge.log).toContain("submit signin username|password")
    expect(setup.bridge.log).toContain("submit code |code")
    expect(setup.bridge.seen.length).toBeGreaterThan(0)
    expect(setup.bridge.seen.every((secret) => secret.spent)).toBe(true)
    const shown = JSON.stringify([setup.panel.snapshot(), setup.attemptOf(begun.id)])
    for (const secret of ["hunter2", "123456", "nope"]) expect(shown).not.toContain(secret)
    expect(setup.credentials.records.size).toBe(0)
    expect(setup.panel.snapshot().connections[0]).toMatchObject({ method: "managed" })
  })

  it("assigns the account of a sign-in begun in a Workspace's settings to that Workspace", async () => {
    const setup = managedSetup()
    const done = await setup.connect({ subject: workspaceSubject("w1") })
    expect(done.state).toMatchObject({ kind: "connected" })
    const [record] = setup.connectionStore.list()
    expect(setup.connectionStore.isAssigned(workspaceSubject("w1"), record?.id ?? "")).toBe(true)
    expect(setup.connectionStore.isAssigned(botSubject("b1"), record?.id ?? "")).toBe(false)
    expect(setup.panel.snapshot().attempts[0]?.subject).toEqual(workspaceSubject("w1"))
  })

  it("ends an attempt the provider refuses, and lets the next one begin", async () => {
    const setup = managedSetup()
    const begun = await setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] })
    const failed = await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "free@proton.test", password: "hunter2" },
    })
    expect(failed.state).toMatchObject({
      kind: "failed",
      reason: { en: "Bridge needs a paid plan" },
    })
    expect(setup.attemptOf(begun.id)).toMatchObject({ live: false })
    expect(setup.connectionStore.list()).toEqual([])
    await expect(
      setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] }),
    ).resolves.toMatchObject({ state: { kind: "step" } })
  })

  it("cancels at the provider when the owner cancels or the attempt expires", async () => {
    const setup = managedSetup()
    const first = await setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] })
    await expect(
      setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] }),
    ).rejects.toThrow("another account is signing in")
    await expect(setup.panel.cancel({ kind: "viewer" }, first.id)).rejects.toThrow("only the owner")
    const cancelled = await setup.panel.cancel(OWNER, first.id)
    expect(cancelled.state).toEqual({ kind: "cancelled", at: expect.any(Number) })
    await setup.panel.cancel(OWNER, first.id)
    expect(setup.bridge.ends()).toHaveLength(1)
    const second = await setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] })
    await setup.clock.advance(10 * 60_000)
    expect(setup.attemptOf(second.id).attempt.state).toMatchObject({
      kind: "failed",
      reason: { en: "the sign-in expired", ja: "サインインの期限が切れました" },
    })
    expect(setup.bridge.ends()).toHaveLength(2)
    await expect(
      setup.panel.submit(OWNER, second.id, "signin", {
        values: { username: "ann@proton.test", password: "hunter2" },
      }),
    ).rejects.toThrow("not the current one")
  })

  it("keeps each kind of provider to its own sign-in", async () => {
    const setup = managedSetup()
    await expect(
      setup.panel.authorize(OWNER, {
        provider: "proton",
        services: ["pmail"],
        origin: "https://dsh.example",
      }),
    ).rejects.toThrow("does not sign in with OAuth")
    await expect(
      setup.panel.configureClient(OWNER, "proton", {
        clientId: "x",
        clientSecret: { op: "keep" },
      }),
    ).rejects.toThrow("does not sign in with OAuth")
    expect(setup.panel.snapshot().providers[0]?.method).toEqual({
      kind: "managed",
      readiness: { state: "ready" },
    })
    setup.bridge.setReadiness({ state: "preparing", step: "downloading Bridge" })
    await expect(
      setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] }),
    ).rejects.toThrow("Proton Mail is not ready: it is being prepared")
  })

  it("signs the same account in again into its connection and keeps its services", async () => {
    const setup = managedSetup()
    await setup.connect()
    const [record] = setup.connectionStore.list()
    setup.bridge.setAccount("user-ann", { kind: "signed-out", reason: "the password changed" })
    await settle()
    expect(setup.connectionStore.get(record?.id ?? "")?.status).toBe("needs-reauth")
    const again = await setup.panel.begin(OWNER, {
      provider: "proton",
      connectionId: record?.id,
    })
    expect(setup.bridge.log).toContain("begin again user-ann")
    expect(setup.attemptOf(again.id)).toMatchObject({ live: true })
    const detail = setup.attemptOf(again.id)
    expect(detail.live && detail.step).toMatchObject({
      fields: [{ key: "username", value: "ann@proton.test" }, { key: "password" }],
    })
    await setup.panel.submit(OWNER, again.id, "signin", {
      values: { username: "ann@proton.test", password: "hunter2" },
    })
    await setup.panel.submit(OWNER, again.id, "verify", { values: {} })
    await setup.panel.submit(OWNER, again.id, "code", { values: { code: "123456" } })
    expect(setup.connectionStore.list()).toHaveLength(1)
    expect(setup.connectionStore.get(record?.id ?? "")).toMatchObject({
      status: "active",
      services: ["pmail"],
    })
  })
})

describe("managed sign-in failures", () => {
  it("fails the attempt and wipes the secrets when the provider throws, and cancels live attempts on dispose", async () => {
    const setup = managedSetup()
    const begun = await setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] })
    const failed = await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "boom@proton.test", password: "hunter2" },
    })
    expect(failed.state).toMatchObject({
      kind: "failed",
      reason: { en: "Proton Mail stopped the sign-in with an error" },
    })
    expect(setup.log.some((line) => line.includes("Bridge stopped"))).toBe(true)
    expect(setup.log.some((line) => line.includes("hunter2"))).toBe(false)
    expect(setup.bridge.seen.every((secret) => secret.spent)).toBe(true)
    expect(setup.bridge.ends()).toHaveLength(1)
    await setup.panel.begin(OWNER, { provider: "proton", services: ["pmail"] })
    setup.managed.dispose()
    await settle()
    expect(setup.bridge.ends()).toHaveLength(2)
  })
})

describe("managed providers and connectors at registration", () => {
  it("checks a managed provider's hooks and a connector's connection kind", () => {
    const { provider } = fakeBridge()
    expect(providerProblem(provider)).toBeUndefined()
    expect(
      providerProblem({ ...provider, open: undefined } as unknown as BotConnectionProvider),
    ).toBe('provider "proton" has no open')
    expect(
      providerProblem({ ...provider, kind: "other" } as unknown as BotConnectionProvider),
    ).toBe('provider "proton" has a kind that is not oauth, managed, credential or secret')
    const base = protonMail([]) as BotConnector<unknown, unknown>
    expect(() => createConnectorCatalog().register(base)).not.toThrow()
    expect(() =>
      createConnectorCatalog().register({
        ...base,
        connections: { kind: "managed", provider: "proton", scopes: ["x"] } as never,
      }),
    ).toThrow("only OAuth has scopes")
    expect(() =>
      createConnectorCatalog().register({
        ...base,
        connections: { provider: "proton" } as never,
      }),
    ).toThrow("kind is not oauth, managed, credential or secret")
  })
})

describe("managed connection status", () => {
  it("follows the provider's account states, only while the provider is ready", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const status = () => {
      const record = setup.connectionStore.get(id)
      return [record?.status, record?.statusReason]
    }
    setup.bridge.setAccount("user-ann", { kind: "failing", reason: "IMAP does not answer" })
    await settle()
    expect(status()).toEqual(["error", { en: "IMAP does not answer" }])
    setup.bridge.setAccount("user-ann", { kind: "active" })
    await settle()
    expect(status()).toEqual(["active", undefined])
    setup.bridge.setReadiness({ state: "preparing" })
    setup.bridge.accounts.delete("user-ann")
    setup.bridge.setAccount("other", { kind: "active" })
    await settle()
    expect(status()).toEqual(["active", undefined])
    await setup.enable(setup.connector as BotConnector<unknown, unknown>, ["b1"])
    await settle()
    expect(setup.readiness.state("b1", "pmail")).toMatchObject({
      state: "unavailable",
      reason: "Proton Mail is not ready: it is being prepared",
    })
    setup.bridge.setReadiness({ state: "ready" })
    await settle()
    expect(status()).toEqual(["revoked", { en: "Proton Mail no longer has this account" }])
  })

  it("reconciles stored accounts when the provider is registered", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    setup.stopStatus()
    setup.bridge.accounts.set("user-ann", { kind: "signed-out", reason: "logged out" })
    expect(setup.connectionStore.get(id)?.status).toBe("active")
    setup.managedStatus.start()
    await settle()
    expect(setup.connectionStore.get(id)).toMatchObject({
      status: "needs-reauth",
      statusReason: { en: "logged out" },
    })
  })
})

describe("managed connection access", () => {
  it("opens the provider's access for each run, releases it, and leaves the status to the account states", async () => {
    const setup = managedSetup()
    await setup.connect()
    await setup.enable(setup.connector as BotConnector<unknown, unknown>, ["b1"])
    await settle()
    const signal = new AbortController().signal
    await setup.broker.call(call({ account: "ann@proton.test", id: "m1" }), signal)
    expect(setup.reads).toEqual(["read m1 in box-user-ann"])
    expect(setup.bridge.log).toContain('open user-ann {"bridgeUserId":"b-user-ann"}')
    expect(setup.bridge.log).toContain("release user-ann")
    setup.bridge.answerOpen(() => ({ ok: false, reason: "the account is syncing" }))
    await expect(
      setup.broker.call(call({ account: "ann@proton.test", id: "m2" }), signal),
    ).rejects.toThrow("Proton Mail cannot use this account now: the account is syncing")
    expect(setup.connectionStore.list()[0]?.status).toBe("active")
    setup.bridge.setAccount("user-ann", { kind: "signed-out", reason: "Bridge refused the login" })
    await settle()
    await expect(
      setup.broker.call(call({ account: "ann@proton.test", id: "m3" }), signal),
    ).rejects.toThrow("must be signed in again")
    expect(setup.connectionStore.list()[0]).toMatchObject({
      status: "needs-reauth",
      statusReason: { en: "Bridge refused the login" },
    })
    expect(setup.reads).toEqual(["read m1 in box-user-ann"])
  })

  it("reports a provider outage without changing the stored status", async () => {
    const setup = managedSetup()
    await setup.connect()
    await setup.enable(setup.connector as BotConnector<unknown, unknown>, ["b1"])
    setup.bridge.setReadiness({
      state: "failed",
      code: "missing-pass",
      reason: "pass is not installed",
    })
    await settle()
    expect(setup.readiness.state("b1", "pmail")).toMatchObject({
      state: "unavailable",
      reason: "Proton Mail is not ready: pass is not installed",
    })
    expect(setup.connectionStore.list()[0]?.status).toBe("active")
    expect(
      setup.accounts.list(botSubject("b1"), setup.connector as BotConnector<unknown, unknown>).text,
    ).toContain("Proton Mail is not ready: pass is not installed")
  })

  it("refuses a connector whose kind does not match its provider", async () => {
    const setup = managedSetup()
    const oauthKind: BotConnector<unknown, unknown> = {
      ...(setup.connector as BotConnector<unknown, unknown>),
      id: "pwrong",
      connections: { kind: "oauth", provider: "proton", scopes: ["mail"] },
    }
    setup.catalog.register(oauthKind)
    expect(setup.accounts.problem(botSubject("b1"), oauthKind)).toBe(
      "Proton Mail uses oauth accounts, but Proton Mail is a managed provider",
    )
  })
})

describe("managed disconnect", () => {
  it("removes the account at the provider, then the connection, its bots and its sender policy", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const removal = await setup.panel.disconnect(OWNER, id)
    expect(removal).toEqual({ connectionId: id, revoked: true })
    expect(setup.bridge.log).toContain("remove user-ann")
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.connectionStore.isAssigned(botSubject("b1"), id)).toBe(false)
    expect(setup.senderStore.policy(id)).toBeUndefined()
  })
})
