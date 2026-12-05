import { describe, expect, it } from "vitest"
import type { BotConnector } from "../src/contract"
import { createSenderPanel } from "../src/host/senders/panel"
import { botSubject } from "../src/shared/connectors"
import { SecretBytes } from "../src/vault-contract"
import { OWNER } from "./connections-support"
import { settle } from "./connectors-support"
import { call, managedSetup } from "./managed-support"

const begin = (setup: ReturnType<typeof managedSetup>, request: Record<string, unknown> = {}) =>
  setup.panel.begin(OWNER, {
    provider: "proton",
    services: ["pmail"],
    subject: botSubject("b1"),
    ...request,
  })

const signIn = { values: { username: "ann@proton.test", password: "hunter2" } }

describe("a managed sign-in that ends while the provider is still answering", () => {
  it("wipes the answer and ends the session once when the owner cancels", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    const hold = setup.bridge.hold("signin")
    const submitted = setup.panel.submit(OWNER, attempt.id, "signin", signIn)
    await hold.reached
    const cancelled = await setup.panel.cancel(OWNER, attempt.id)
    expect(cancelled.state).toMatchObject({ kind: "cancelled" })
    expect(setup.bridge.seen.every((secret) => secret.spent)).toBe(true)
    expect(setup.bridge.ends()).toEqual(["end stopped"])
    hold.open()
    await submitted
    expect(setup.bridge.ends()).toEqual(["end stopped"])
    expect(setup.attemptOf(attempt.id).attempt.state).toMatchObject({ kind: "cancelled" })
  })

  it("wipes the answer and ends the session once when the attempt expires", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    const hold = setup.bridge.hold("signin")
    const submitted = setup.panel.submit(OWNER, attempt.id, "signin", signIn)
    await hold.reached
    await setup.clock.advance(10 * 60_000)
    expect(setup.bridge.seen.every((secret) => secret.spent)).toBe(true)
    expect(setup.bridge.ends()).toEqual(["end stopped"])
    hold.open()
    await submitted
    expect(setup.attemptOf(attempt.id).attempt.state).toMatchObject({
      kind: "failed",
      reason: { en: "the sign-in expired" },
    })
  })

  it("writes nothing when bot-core is stopped before the provider answers done", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    await setup.panel.submit(OWNER, attempt.id, "signin", signIn)
    await setup.panel.submit(OWNER, attempt.id, "verify", { values: {} })
    const hold = setup.bridge.hold("code")
    const submitted = setup.panel.submit(OWNER, attempt.id, "code", { values: { code: "123456" } })
    await hold.reached
    setup.managed.dispose()
    await settle()
    expect(setup.bridge.seen.every((secret) => secret.spent)).toBe(true)
    expect(setup.bridge.ends()).toEqual(["end stopped"])
    hold.open()
    await submitted
    await settle()
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.bridge.ends()).toEqual(["end stopped"])
  })

  it("ends a session whose begin answers after bot-core stopped", async () => {
    const setup = managedSetup()
    const hold = setup.bridge.holdBegin()
    const begun = begin(setup)
    await hold.reached
    setup.managed.dispose()
    hold.open()
    await expect(begun).rejects.toThrow("bot-core is stopping")
    expect(setup.bridge.ends()).toEqual(["end stopped"])
  })

  it("cannot be cancelled or expire while the account is being stored", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    await setup.panel.submit(OWNER, attempt.id, "signin", signIn)
    await setup.panel.submit(OWNER, attempt.id, "verify", { values: {} })
    const start = setup.senderStore.start
    let release = () => {}
    let reached = () => {}
    const stored = new Promise<void>((resolve) => {
      reached = resolve
    })
    setup.senderStore.start = async (...args) => {
      reached()
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return start(...args)
    }
    const submitted = setup.panel.submit(OWNER, attempt.id, "code", { values: { code: "123456" } })
    await stored
    await setup.panel.cancel(OWNER, attempt.id)
    await setup.clock.advance(10 * 60_000)
    expect(setup.bridge.ends()).toEqual([])
    release()
    const done = await submitted
    expect(done.state).toMatchObject({ kind: "connected" })
    expect(setup.connectionStore.list()).toHaveLength(1)
    expect(setup.bridge.ends()).toEqual(["end kept"])
  })
})

describe("the end of a managed sign-in", () => {
  it("is called exactly once for every outcome", async () => {
    const setup = managedSetup({ parallel: true })
    await setup.connect()
    expect(setup.bridge.ends()).toEqual(["end kept"])
    const failed = await begin(setup)
    await setup.panel.submit(OWNER, failed.id, "signin", {
      values: { username: "free@proton.test", password: "hunter2" },
    })
    const thrown = await begin(setup)
    await setup.panel.submit(OWNER, thrown.id, "signin", {
      values: { username: "boom@proton.test", password: "hunter2" },
    })
    const cancelled = await begin(setup)
    await setup.panel.cancel(OWNER, cancelled.id)
    await setup.panel.cancel(OWNER, cancelled.id)
    expect(setup.bridge.ends()).toEqual(["end kept", "end stopped", "end stopped", "end stopped"])
    expect(setup.bridge.log).not.toContain("ended twice")
  })

  it("discards the account when a sign-in again finds another one, and keeps the old record", async () => {
    const setup = managedSetup()
    await setup.connect()
    const [record] = setup.connectionStore.list()
    setup.bridge.setAccount("user-ann", { kind: "signed-out", reason: "logged out" })
    await settle()
    setup.bridge.finishAs("user-bob")
    const again = await begin(setup, { connectionId: record?.id, services: undefined })
    const end = await setup.signInAnn(again.id)
    expect(end.state).toMatchObject({ kind: "failed" })
    expect(JSON.stringify(setup.attemptOf(again.id).attempt.state)).toContain("you signed in as")
    expect(setup.connectionStore.list()).toEqual([
      expect.objectContaining({ id: record?.id, status: "needs-reauth" }),
    ])
    expect(setup.bridge.ends()).toEqual(["end kept", "end discarded"])
  })

  it("discards the account when the connection was removed during a sign-in again", async () => {
    const setup = managedSetup()
    await setup.connect()
    const [record] = setup.connectionStore.list()
    const again = await begin(setup, { connectionId: record?.id, services: undefined })
    await setup.connectionStore.remove(record?.id ?? "")
    await setup.signInAnn(again.id)
    expect(setup.attemptOf(again.id).attempt.state).toMatchObject({
      kind: "failed",
      reason: { en: "the connection was removed meanwhile" },
    })
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.bridge.ends()).toEqual(["end kept", "end discarded"])
  })

  it("discards an account whose reference is too large", async () => {
    const setup = managedSetup()
    setup.bridge.referenceOf({ blob: "x".repeat(5000) })
    const end = await setup.connect()
    expect(end.state).toMatchObject({ kind: "failed" })
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.bridge.ends()).toEqual(["end discarded"])
  })

  it("survives an end hook that throws, and reports it", async () => {
    const setup = managedSetup()
    setup.bridge.onEnd(() => {
      throw new Error("Bridge went away")
    })
    const attempt = await begin(setup)
    await setup.panel.cancel(OWNER, attempt.id)
    await settle()
    expect(setup.log.some((line) => line.includes("Bridge went away"))).toBe(true)
    await setup.clock.advance(10 * 60_000)
  })
})

describe("what a provider gives a managed sign-in", () => {
  it("is rebuilt from the keys bot-core checks", async () => {
    const setup = managedSetup()
    setup.bridge.firstStep({
      kind: "form",
      id: "signin",
      token: "t0p",
      fields: [
        { key: "username", kind: "email", required: true, value: "ann@proton.test", debug: "x" },
        { key: "password", kind: "secret", required: true, hint: "hunter2" },
      ],
    })
    const attempt = await begin(setup)
    const detail = setup.attemptOf(attempt.id)
    expect(detail).toMatchObject({ live: true })
    expect(detail.live && detail.step).toEqual({
      kind: "form",
      id: "signin",
      fields: [
        { key: "username", kind: "email", required: true, value: "ann@proton.test" },
        { key: "password", kind: "secret", required: true },
      ],
    })
  })

  it.each([
    [{ kind: "open-url", id: "verify", url: "http://verify.proton.test/" }, "not https"],
    [
      {
        kind: "form",
        id: "signin",
        fields: [{ key: "p", kind: "secret", required: true, value: "x" }],
      },
      "cannot have a value",
    ],
    [
      {
        kind: "form",
        id: "signin",
        fields: [
          { key: "a", kind: "text", required: true },
          { key: "a", kind: "text", required: true },
        ],
      },
      "unique field key",
    ],
  ])("refuses a bad first step and ends the session: %j", async (step, problem) => {
    const setup = managedSetup()
    setup.bridge.firstStep(step)
    await expect(begin(setup)).rejects.toThrow(problem)
    await settle()
    expect(setup.bridge.ends()).toEqual(["end stopped"])
  })
})

describe("managed sign-in attempts at the cap", () => {
  it("drops ended attempts first and refuses a new one when 20 are live", async () => {
    const setup = managedSetup({ parallel: true })
    const ended = await begin(setup)
    await setup.panel.cancel(OWNER, ended.id)
    const live = []
    for (let i = 0; i < 20; i += 1) live.push(await begin(setup))
    expect(() => setup.attemptOf(ended.id)).toThrow("no such sign-in")
    await expect(begin(setup)).rejects.toThrow("20 sign-ins are running")
    for (const attempt of live) {
      expect(setup.attemptOf(attempt.id).attempt.state.kind).toBe("step")
    }
    expect(setup.bridge.ends()).toEqual(["end stopped", "end stopped"])
  })
})

describe("what a managed sign-in shows", () => {
  it("keeps the provider's and bot-core's reasons out of the snapshot that everyone sees", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    await setup.panel.submit(OWNER, attempt.id, "signin", {
      values: { username: "free@proton.test", password: "hunter2" },
    })
    const shown = JSON.stringify(setup.panel.snapshot())
    expect(shown).not.toContain("paid plan")
    expect(setup.panel.snapshot().attempts[0]?.state).toMatchObject({
      kind: "failed",
      reason: { en: "The sign-in did not finish." },
    })
    expect(setup.attemptOf(attempt.id).attempt.state).toMatchObject({
      reason: { en: "Bridge needs a paid plan" },
    })
  })

  it("keeps the secret values out of warnings, errors and stored rows", async () => {
    const setup = managedSetup()
    const attempt = await begin(setup)
    await setup.panel.submit(OWNER, attempt.id, "signin", {
      values: { username: "boom@proton.test", password: "s3cr3t-value" },
    })
    await setup.connect()
    const errors: string[] = []
    const second = await begin(setup)
    await setup.panel
      .submit(OWNER, second.id, "signin", { values: { username: "x", password: "y".repeat(2000) } })
      .catch((error: unknown) => errors.push(String(error)))
    const everything = JSON.stringify([
      setup.log,
      errors,
      setup.connectionStore.list(),
      setup.panel.snapshot(),
      setup.attemptOf(attempt.id),
      [...setup.credentials.records],
    ])
    for (const secret of ["s3cr3t-value", "hunter2", "123456", "y".repeat(50)]) {
      expect(everything).not.toContain(secret)
    }
  })

  it("uses the services the owner picked when a new sign-in finds a known account", async () => {
    const setup = managedSetup()
    const other: BotConnector<unknown, unknown> = {
      ...(setup.connector as BotConnector<unknown, unknown>),
      id: "pcal",
      name: "Proton Calendar",
    }
    setup.catalog.register(other)
    await setup.connect({ services: ["pmail"] })
    await setup.connect({ services: ["pcal"] })
    expect(setup.connectionStore.list()).toEqual([
      expect.objectContaining({ services: ["pmail", "pcal"] }),
    ])
    const [record] = setup.connectionStore.list()
    await expect(
      setup.panel.begin(OWNER, {
        provider: "proton",
        services: ["pmail"],
        connectionId: record?.id,
      }),
    ).rejects.toThrow('"services" is not part of a sign-in again')
  })
})

describe("managed connection access", () => {
  it("refuses an account that was removed meanwhile, without opening it", async () => {
    const setup = managedSetup()
    await setup.connect()
    await setup.enable(setup.connector as BotConnector<unknown, unknown>, ["b1"])
    await settle()
    const [record] = setup.connectionStore.list()
    if (record === undefined) throw new Error("no record")
    await setup.connectionStore.remove(record.id)
    await expect(
      setup.runs.prepare(
        botSubject("b1"),
        setup.catalog.tool("pmail", "read") ?? (undefined as never),
        { kind: "call" },
        new AbortController().signal,
        { kind: "execute", connection: record },
      ),
    ).rejects.toThrow("the account is no longer connected")
    expect(setup.bridge.log.filter((line) => line.startsWith("open"))).toEqual([])
  })

  it("names an account that cannot be used, apart from one that must be signed in again", async () => {
    const setup = managedSetup()
    await setup.connect()
    await setup.enable(setup.connector as BotConnector<unknown, unknown>, ["b1"])
    setup.bridge.setAccount("user-ann", { kind: "failing", reason: "IMAP does not answer" })
    await settle()
    await expect(
      setup.broker.call(
        call({ account: "ann@proton.test", id: "m1" }),
        new AbortController().signal,
      ),
    ).rejects.toThrow("the account ann@proton.test cannot be used now: IMAP does not answer")
  })

  it("releases what it opened when an event poll ends", async () => {
    const setup = managedSetup()
    const polls: string[] = []
    const news: BotConnector<unknown, unknown> = {
      ...(setup.connector as BotConnector<unknown, unknown>),
      id: "pnews",
      name: "Proton News",
      subjects: ["bot"],
      sessions: "main",
      connections: { kind: "managed", provider: "proton" },
      events: {
        kinds: [{ kind: "pnews.item", label: { en: "New item" } }],
        delivery: "queue",
        intervalMs: 60_000,
        async poll(source) {
          polls.push(JSON.stringify(source.connection.access))
          return { events: [], cursor: { at: 1 } }
        },
      },
    }
    setup.catalog.register(news)
    await setup.connect({ services: ["pnews"] })
    await setup.settings.configure(botSubject("b1"), news, {
      enabled: true,
      values: {},
      events: "queue",
    })
    await settle()
    const poller = setup.poller()
    poller.sync()
    for (let i = 0; i < 20 && polls.length === 0; i += 1) await settle()
    await settle()
    poller.dispose()
    expect(polls).toEqual(['{"mailbox":"box-user-ann"}'])
    expect(setup.bridge.log).toContain("release user-ann")
  })
})

describe("a recipients scan of a managed account", () => {
  it("releases what it opened when the scan ends", async () => {
    const setup = managedSetup()
    const mail: BotConnector<unknown, unknown> = {
      ...(setup.connector as BotConnector<unknown, unknown>),
      id: "pmailx",
      senders: {
        kind: "email",
        verification: { en: "Mail whose sender the test service could not verify" },
        async recipients(lookup) {
          setup.bridge.log.push(`scan ${JSON.stringify(lookup.connection.access)}`)
          return { scanned: 0, recipients: [] }
        },
      },
    }
    setup.catalog.register(mail)
    await setup.connect({ services: ["pmailx"] })
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const panel = createSenderPanel({
      policies: setup.senderPolicies,
      connections: setup.connectionStore,
      catalog: setup.catalog,
      account: (connectionId) => connectionId,
      connection: setup.open,
      deadline: () => new AbortController().signal,
    })
    await panel.recipients(OWNER, "pmailx", id, undefined)
    expect(setup.bridge.log).toContain('scan {"mailbox":"box-user-ann"}')
    expect(setup.bridge.log.indexOf("release user-ann")).toBeGreaterThan(
      setup.bridge.log.indexOf('scan {"mailbox":"box-user-ann"}'),
    )
  })
})

describe("managed disconnect when the provider cannot remove the account", () => {
  it.each([
    [
      "refuses",
      () => Promise.resolve({ removed: false as const, reason: "Bridge is busy" }),
      "Bridge is busy",
    ],
    ["throws", () => Promise.reject(new Error("Bridge crashed")), "Bridge crashed"],
  ])(
    "keeps a pending removal when the provider %s, and finishes it once the provider is ready",
    async (_how, answer, problem) => {
      const setup = managedSetup()
      await setup.connect()
      const id = setup.connectionStore.list()[0]?.id ?? ""
      setup.bridge.answerRemove(answer)
      const removal = await setup.panel.disconnect(OWNER, id)
      expect(removal).toMatchObject({ connectionId: id, revoked: false })
      expect(JSON.stringify(removal)).toContain(problem)
      expect(setup.connectionStore.list()).toEqual([])
      expect(setup.connectionStore.isAssigned(botSubject("b1"), id)).toBe(false)
      expect(setup.senderStore.policy(id)).toBeUndefined()
      expect(setup.panel.snapshot().removals).toEqual([
        expect.objectContaining({ connectionId: id, provider: "proton", label: "ann@proton.test" }),
      ])
      setup.bridge.answerRemove(undefined)
      setup.bridge.setReadiness({ state: "preparing" })
      setup.bridge.setReadiness({ state: "ready" })
      await settle()
      expect(setup.panel.snapshot().removals).toEqual([])
      expect(setup.bridge.log.filter((line) => line === "remove user-ann")).toHaveLength(2)
    },
  )

  it("keeps a pending removal while the provider is not registered, and finishes it when it comes back", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    setup.provider.unregister()
    const removal = await setup.panel.disconnect(OWNER, id)
    expect(removal).toMatchObject({ revoked: false })
    expect(JSON.stringify(removal)).toContain('the provider \\"proton\\" is not registered now')
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.panel.snapshot().removals).toHaveLength(1)
    setup.provider.register()
    await settle()
    expect(setup.panel.snapshot().removals).toEqual([])
    expect(setup.bridge.log).toContain("remove user-ann")
  })

  it("drops a pending removal when the same account is signed in again", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    setup.bridge.answerRemove(() => Promise.reject(new Error("Bridge crashed")))
    await setup.panel.disconnect(OWNER, id)
    expect(setup.panel.snapshot().removals).toHaveLength(1)
    setup.bridge.answerRemove(undefined)
    await setup.connect()
    expect(setup.panel.snapshot().removals).toEqual([])
    setup.bridge.setReadiness({ state: "preparing" })
    setup.bridge.setReadiness({ state: "ready" })
    await settle()
    expect(setup.bridge.log.filter((line) => line === "remove user-ann")).toHaveLength(1)
    expect(setup.connectionStore.list()[0]?.status).toBe("active")
  })

  it("forgets the connection before it asks the provider to remove the account", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const seen: number[] = []
    setup.bridge.answerRemove(async () => {
      seen.push(setup.connectionStore.list().length, setup.panel.snapshot().removals.length)
      return { removed: true }
    })
    await setup.panel.disconnect(OWNER, id)
    expect(seen).toEqual([0, 1])
    expect(setup.panel.snapshot().removals).toEqual([])
  })

  it("cancels a live sign-in again of the connection before it removes it", async () => {
    const setup = managedSetup()
    await setup.connect()
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const again = await begin(setup, { connectionId: id, services: undefined })
    await setup.panel.disconnect(OWNER, id)
    expect(setup.attemptOf(again.id).attempt.state).toMatchObject({
      kind: "failed",
      reason: { en: "the connection was disconnected", ja: "つながりを切断しました" },
    })
    expect(setup.bridge.ends()).toEqual(["end kept", "end stopped"])
    expect(setup.bridge.log.indexOf("end stopped")).toBeLessThan(
      setup.bridge.log.indexOf("remove user-ann"),
    )
  })
})

describe("SecretBytes copies", () => {
  it("give a second secret with the same bytes, and leave the first usable", async () => {
    const secret = SecretBytes.from(new TextEncoder().encode("hunter2"))
    const copy = secret.copy()
    expect(await copy.use((bytes) => new TextDecoder().decode(bytes))).toBe("hunter2")
    expect(secret.spent).toBe(false)
    secret.wipe()
    expect(() => secret.copy()).toThrow("already used")
  })
})
