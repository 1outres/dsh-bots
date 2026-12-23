import type {
  BotChannelConnectionState,
  BotChannelLink,
  BotInboundMessage,
} from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import type { MatrixApi, MatrixSignIn, MatrixSync } from "../../src/matrix/host/matrix"
import { createMatrixAccountChannel } from "../../src/matrix-account/host/channel"
import type { MatrixAccountSettings } from "../../src/matrix-account/host/fields"
import { event, fakeApi, immediate, memoryTables, settle } from "../matrix/support"

const BOT = "@bot:example.org"
const ALICE = "@alice:example.org"
const SETTINGS: MatrixAccountSettings = {
  user: BOT,
  password: "pw",
  accessToken: "",
  homeserver: "https://hs.example",
  home: "dm",
  approvers: [ALICE],
  language: "",
}
const signal = new AbortController().signal
const request = (settings: Partial<MatrixAccountSettings> = {}, id = "b1") => ({
  bot: { id, name: "Bot" },
  settings: { ...SETTINGS, ...settings },
  shared: {},
  signal,
})

function harness(overrides: Partial<MatrixApi> = {}, signIn: Partial<MatrixSignIn> = {}) {
  const batches: MatrixSync[] = [
    { nextBatch: "n1", joined: new Map(), invited: new Map(), left: new Set() },
  ]
  const wake = new Set<() => void>()
  const opened: { homeserver: string; token: string; owner: string | undefined }[] = []
  const logins: string[] = []
  const api = fakeApi({
    whoami: async () => BOT,
    sync: async (asked) => {
      for (;;) {
        const next = batches.shift()
        if (next !== undefined) return next
        await new Promise<void>((resolve) => {
          wake.add(resolve)
          asked.signal.addEventListener("abort", () => resolve(), { once: true })
        })
        if (asked.signal.aborted) throw new Error("aborted")
      }
    },
    ...overrides,
  })
  const tables = memoryTables()
  const channel = createMatrixAccountChannel({
    open: (homeserver, tokens, owner) => ({
      ...api,
      user: owner,
      whoami: async (asked) => {
        const token = typeof tokens === "string" ? tokens : await tokens.current(asked)
        opened.push({ homeserver, token, owner })
        return api.whoami(asked)
      },
    }),
    signIn: {
      login: async (login) => {
        logins.push(login.deviceId)
        return { userId: login.userId, token: `token${logins.length}` }
      },
      discover: async () => undefined,
      ...signIn,
    },
    tables,
    scheduler: immediate,
    signal,
    now: () => 1,
    warn: () => {},
  })
  const connect = (botId: string) => {
    const delivered: BotInboundMessage[] = []
    const states: BotChannelConnectionState[] = []
    const link = {
      bot: { id: botId, name: "Bot" },
      settings: SETTINGS,
      shared: {},
      signal,
      commands: [],
      deliver: async (message: BotInboundMessage) => {
        delivered.push(message)
        return {
          delivered: true,
          receipt: { requestId: "r", sessionId: "s", mode: "queue", images: 0, saved: [] },
        }
      },
      openActions: () => [],
      openSenderInquiries: () => [],
      activity: () => "idle",
      report: (state: BotChannelConnectionState) => void states.push(state),
      reportProfile: () => {},
    } as unknown as BotChannelLink<MatrixAccountSettings, Record<never, never>>
    return { connection: channel.connect(link), delivered, states }
  }
  const push = (roomId: string, ...events: ReturnType<typeof event>[]) => {
    batches.push({
      nextBatch: "n2",
      joined: new Map([[roomId, { timeline: events, limited: false, state: [] }]]),
      invited: new Map(),
      left: new Set(),
    })
    for (const resolve of wake) resolve()
    wake.clear()
  }
  return { api, channel, connect, push, tables, logins, opened }
}

describe("Matrix account channel", () => {
  it("signs in with the password, keeps the account's profile, and talks only at the home", async () => {
    const h = harness()
    const { connection, delivered, states } = h.connect("b1")
    await settle()
    expect(states.at(-1)).toMatchObject({ state: "connected", account: BOT })
    expect(h.logins).toEqual(["DSHBOTS_b1"])
    expect(h.api.calls.map((call) => call.method)).not.toContain("setDisplayName")
    expect(h.api.calls.map((call) => call.method)).not.toContain("register")
    h.push(
      "!dm:example.org",
      event({ eventId: "$1", sender: ALICE }),
      event({ eventId: "$2", sender: BOT }),
    )
    await settle()
    h.push("!other:example.org", event({ eventId: "$3", sender: ALICE }))
    await settle()
    expect(delivered.map((message) => message.sender.id)).toEqual([ALICE])
    await connection.receive({
      kind: "reply",
      reply: { id: "m", text: "**hello**", interrupted: false },
    })
    const sent = h.api.calls.filter((call) => call.method === "send").at(-1)
    expect(sent?.args[0]).toBe("!dm:example.org")
    expect(sent?.args[2]).toMatchObject({ msgtype: "m.text", body: "**hello**" })
    await connection.close()
  })

  it("shares one login between the settings and the connection of a bot", async () => {
    const h = harness()
    expect(await h.channel.check?.(request())).toEqual({ ok: true })
    const { connection } = h.connect("b1")
    await settle()
    expect(h.logins).toHaveLength(1)
    await connection.close()
  })

  it("lets one bot at a time use an account", async () => {
    const h = harness()
    const first = h.connect("b1")
    await settle()
    const second = h.connect("b2")
    await settle()
    expect(second.states.at(-1)).toMatchObject({
      state: "failed",
      message: expect.stringContaining("Another bot"),
    })
    expect(await h.channel.check?.(request({}, "b2"))).toMatchObject({ ok: false })
    await first.connection.close()
    await second.connection.close()
    expect(await h.channel.check?.(request({}, "b2"))).toEqual({ ok: true })
  })

  it("forgets the home and position of the account a bot used before", async () => {
    const h = harness()
    await h.tables.accounts.put("b1", {
      botId: "b1",
      userId: "@old:example.org",
      serverName: "example.org",
      state: "active",
      createdAt: 1,
      updatedAt: 1,
    })
    await h.tables.homes.put("b1", {
      botId: "b1",
      owner: ALICE,
      roomId: "!old:example.org",
      updatedAt: 1,
    })
    await h.tables.cursors.put("b1", {
      botId: "b1",
      since: "old",
      roomId: "!old:example.org",
      updatedAt: 1,
    })
    const { connection } = h.connect("b1")
    await settle()
    expect(h.tables.homes.get("b1")?.roomId).toBe("!dm:example.org")
    expect(h.tables.cursors.get("b1")?.since).toBe("n1")
    await connection.close()
  })

  it("refuses the bot's own account as an owner, a login of someone else, and no login at all", async () => {
    const h = harness()
    expect(await h.channel.check?.(request({ approvers: [BOT] }))).toMatchObject({
      ok: false,
      reason: { en: expect.stringContaining("the bot itself uses") },
    })
    expect(await h.channel.check?.(request({ password: "" }))).toMatchObject({
      ok: false,
      reason: { en: expect.stringContaining("password or an access token") },
    })
    const other = harness({ whoami: async () => "@eve:example.org" })
    expect(await other.channel.check?.(request())).toMatchObject({
      ok: false,
      reason: { en: expect.stringContaining("@eve:example.org") },
    })
  })

  it("uses an access token without a login, at the homeserver found for the server name", async () => {
    const h = harness({}, { discover: async (name) => `https://found.${name}` })
    expect(
      await h.channel.check?.(request({ password: "", accessToken: "tok", homeserver: "" })),
    ).toEqual({ ok: true })
    expect(h.logins).toEqual([])
    expect(h.opened).toEqual([
      { homeserver: "https://found.example.org", token: "tok", owner: BOT },
    ])
    const lost = harness()
    expect(await lost.channel.check?.(request({ homeserver: "" }))).toMatchObject({
      ok: false,
      reason: { en: expect.stringContaining("Enter the homeserver URL") },
    })
  })

  it("lists rooms with their people, without encrypted ones", async () => {
    const state = (type: string, content: Record<string, unknown>) =>
      event({ eventId: `$${type}`, type, content, stateKey: "" })
    const room = (states: ReturnType<typeof event>[], heroes: string[] = []) => ({
      timeline: [],
      limited: false,
      state: states,
      heroes,
      memberCount: 2,
    })
    const h = harness({
      sync: async () => ({
        nextBatch: "n",
        joined: new Map([
          ["!a:x", room([state("m.room.name", { name: "Team" })])],
          ["!b:x", room([state("m.room.encryption", { algorithm: "x" })])],
          ["!c:x", room([], [BOT, ALICE])],
        ]),
        invited: new Map(),
        left: new Set(),
      }),
    })
    const answer = await h.channel.options?.({ ...request(), source: "home" })
    expect(answer?.state === "ready" && answer.options.map((o) => [o.value, o.label.en])).toEqual([
      ["dm", "Direct chat"],
      ["!a:x", "Team"],
      ["!c:x", ALICE],
    ])
  })
})
