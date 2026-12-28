import type {
  BotChannelConnectionState,
  BotChannelLink,
  BotDeliveryFailure,
  BotInboundMessage,
  ChannelInquiryView,
  InquiryAnswerResult,
} from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { createMatrixBridge } from "../../src/matrix/host/bridge"
import type { MatrixSettings } from "../../src/matrix/host/fields"
import type { MatrixEvent, MatrixSync } from "../../src/matrix/host/matrix"
import { openAccountRecords } from "../../src/matrix/host/records/accounts"
import { openCursorRecords } from "../../src/matrix/host/records/cursors"
import { openHomeRecords } from "../../src/matrix/host/records/homes"
import type { MatrixShared } from "../../src/matrix/host/shared-fields"
import { event, fakeApi, immediate, memoryTables, settle } from "./support"

const SHARED: MatrixShared = {
  server: "synapse",
  homeserver: "https://hs.example",
  asToken: "tok",
  prefix: "dshbots",
  defaultOwner: "",
}

function harness(
  cursor?: {
    readonly since: string
    readonly roomId: string
    readonly lastEventId: string
  },
  language = "",
) {
  const batches: MatrixSync[] = []
  let release: () => void = () => {}
  const api = fakeApi({
    sync: async (request) => {
      const next = batches.shift()
      if (next !== undefined) return next
      await new Promise<void>((resolve) => {
        release = resolve
        request.signal.addEventListener("abort", () => resolve(), { once: true })
      })
      throw new Error("aborted")
    },
  })
  const delivered: BotInboundMessage[] = []
  let refusal: BotDeliveryFailure | undefined
  const states: BotChannelConnectionState[] = []
  const answers: unknown[] = []
  const inquiryAnswers: { inquiryId: string; choice: string; person: string }[] = []
  let answerInquiry: (inquiryId: string, choice: string) => InquiryAnswerResult = () => ({
    accepted: false,
    reason: "not-found",
  })
  let shownInquiry: ChannelInquiryView | undefined
  const runs: string[] = []
  const controller = new AbortController()
  const link: BotChannelLink<MatrixSettings, MatrixShared> = {
    bot: { id: "b1", name: "Bot" },
    settings: { home: "dm", approvers: ["@alice:example.org"], language },
    shared: SHARED,
    signal: controller.signal,
    commands: [{ id: "status", description: { en: "status" }, access: "anyone" }],
    deliver: async (message) => {
      if (refusal !== undefined) return { delivered: false, failure: refusal }
      delivered.push(message)
      return {
        delivered: true,
        receipt: {
          requestId: "request-1",
          sessionId: "s",
          mode: "queue",
          images: 0,
          saved: [],
        },
      }
    },
    run: async (command) => {
      runs.push(command)
      return {
        ok: true,
        result: { command: "status", status: { activity: "idle", loaded: false, queued: 0 } },
      }
    },
    answer: async (_id, answer) => {
      answers.push(answer)
      return { accepted: true }
    },
    hold: async () => ({ accepted: true }),
    decide: async () => ({ accepted: false, reason: "not-found" }),
    pendingActions: () => ({ ok: true, actions: [] }),
    openActions: () => [],
    connectorAction: () => undefined,
    answerInquiry: async (inquiryId, choice, person) => {
      inquiryAnswers.push({ inquiryId, choice, person })
      return answerInquiry(inquiryId, choice)
    },
    pendingInquiries: () => ({ ok: true, inquiries: [] }),
    openInquiries: () => [],
    inquiry: (inquiryId) => (shownInquiry?.id === inquiryId ? shownInquiry : undefined),
    activity: () => "idle",
    report: (state) => void states.push(state),
    reportProfile: () => {},
  }
  const tables = memoryTables()
  if (cursor !== undefined) void tables.cursors.put("b1", { botId: "b1", ...cursor, updatedAt: 1 })
  const push = (...events: MatrixEvent[]) => {
    batches.push({
      nextBatch: `n${batches.length + 2}`,
      joined: new Map([["!dm:example.org", { timeline: events, limited: false, state: [] }]]),
      invited: new Map(),
      left: new Set(),
    })
    release()
  }
  if (cursor === undefined) {
    batches.push({ nextBatch: "n1", joined: new Map(), invited: new Map(), left: new Set() })
  } else {
    void tables.homes.put("b1", {
      botId: "b1",
      owner: "@alice:example.org",
      roomId: cursor.roomId,
      updatedAt: 1,
    })
  }
  const connection = createMatrixBridge({
    link,
    open: () => api,
    tables,
    accounts: openAccountRecords(tables, () => 1),
    homes: openHomeRecords(tables, () => 1),
    cursors: openCursorRecords(tables, () => 1),
    scheduler: immediate,
    warn: () => {},
  })
  return {
    api,
    connection,
    push,
    delivered,
    states,
    answers,
    inquiryAnswers,
    runs,
    controller,
    tables,
    answerInquiryWith(next: (inquiryId: string, choice: string) => InquiryAnswerResult) {
      answerInquiry = next
    },
    keepInquiry(next: ChannelInquiryView | undefined) {
      shownInquiry = next
    },
    refuse(next: BotDeliveryFailure) {
      refusal = next
    },
  }
}

const sends = (api: ReturnType<typeof fakeApi>) =>
  api.calls
    .filter((call) => call.method === "send")
    .map((call) => call.args[2] as Record<string, unknown>)

describe("Matrix bridge", () => {
  it("says the bot's VM is being updated in the bot's language when a message is not delivered", async () => {
    const h = harness(undefined, "ja")
    await settle()
    h.refuse({
      code: "vm-updating",
      message: "The bot's VM is being updated. Send the message again when it is done.",
      values: {},
    })
    h.push(event({ eventId: "$vm", content: { msgtype: "m.text", body: "hello" } }))
    await settle()
    expect(sends(h.api).at(-1)).toMatchObject({
      msgtype: "m.notice",
      body: "⚠️ 届けられませんでした: ボットの VM を更新しています。完了してからもう一度送ってください。",
    })
    expect(h.delivered).toEqual([])
    h.controller.abort()
  })

  it("says the realizer's problem when the bot's preset is unavailable", async () => {
    const h = harness()
    await settle()
    const problem = "registration failed: boom"
    h.refuse({ code: "preset-unavailable", message: problem, values: { problem } })
    h.push(event({ eventId: "$preset", content: { msgtype: "m.text", body: "hello" } }))
    await settle()
    expect(sends(h.api).at(-1)).toMatchObject({
      msgtype: "m.notice",
      body: `⚠️ Not delivered: The bot's Agent preset is not ready: ${problem}`,
    })
    h.controller.abort()
  })

  it("keeps the last delivered event across syncs without news, so a later gap is caught up", async () => {
    const h = harness({ since: "s0", roomId: "!dm:example.org", lastEventId: "$old" })
    await settle()
    h.push()
    await settle()
    expect(h.tables.cursors.get("b1")).toMatchObject({ since: "n2", lastEventId: "$old" })
    h.controller.abort()
  })

  it("makes the bot's DM with its owner, reports connected, and takes the owner's messages once", async () => {
    const h = harness()
    await settle()
    expect(h.api.calls.find((call) => call.method === "createRoom")?.args[0]).toMatchObject({
      isDirect: true,
      invite: ["@alice:example.org"],
    })
    expect(h.states.at(-1)).toMatchObject({
      state: "connected",
      account: "@dshbots_b1:example.org",
    })
    const hello = event({ eventId: "$hi", content: { msgtype: "m.text", body: "hello" } })
    h.push(hello, event({ eventId: "$x", sender: "@mallory:example.org" }), hello)
    await settle()
    expect(
      h.delivered.map((message) => [message.text, message.sender.handle, message.place.kind]),
    ).toEqual([["hello", "@alice:example.org", "direct"]])
    expect(
      sends(h.api).find(
        (content) => (content["m.relates_to"] as Record<string, unknown> | undefined)?.key === "👀",
      ),
    ).toBeDefined()
    expect(h.api.calls.some((call) => call.method === "receipt" && call.args[1] === "$hi")).toBe(
      true,
    )
    expect(h.tables.cursors.get("b1")).toMatchObject({ since: "n2", lastEventId: "$x" })
    h.controller.abort()
  })

  it("answers a command with a notice, and a question card with the owner's reaction", async () => {
    const h = harness()
    await settle()
    h.push(event({ eventId: "$c", content: { msgtype: "m.text", body: "!status" } }))
    await settle()
    expect(h.runs).toEqual(["status"])
    expect(sends(h.api).at(-1)).toMatchObject({ msgtype: "m.notice" })
    await h.connection.receive({
      kind: "interaction-opened",
      interaction: {
        id: "i1",
        kind: "question",
        questions: [
          {
            id: "q",
            question: "Pick",
            options: [{ label: "A" }, { label: "B" }],
            multiSelect: false,
          },
        ],
      },
    })
    await settle()
    const cardIndex = h.api.calls.findIndex(
      (call) =>
        call.method === "send" &&
        String((call.args[2] as Record<string, unknown>).body).includes("Pick"),
    )
    const cardId = `$sent${h.api.calls.slice(0, cardIndex + 1).filter((call) => call.method === "send").length}`
    h.push(
      event({
        eventId: "$r",
        type: "m.reaction",
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: cardId, key: "2️⃣" } },
      }),
    )
    await settle()
    expect(h.answers).toEqual([{ kind: "question", answers: [{ id: "q", selected: ["B"] }] }])
    expect(h.delivered).toEqual([])
    h.controller.abort()
  })

  it("shows a question as a numbered card and takes a reaction or !answer as its answer", async () => {
    const h = harness()
    await settle()
    const open = {
      id: "inq-1",
      title: "Allow mail from cy@gmail.com?",
      body: "2 message(s) are waiting.",
      choices: [
        { id: "allow-address", label: "Allow address", tone: "allow" as const },
        { id: "deny-address", label: "Deny address", tone: "deny" as const },
      ],
      connector: "Gmail",
      account: "alice@example.com",
      createdAt: 1,
      updatedAt: 1,
      expiresAt: 2_000_000,
      status: { state: "open" as const },
    } satisfies ChannelInquiryView
    const closed = {
      ...open,
      updatedAt: 3,
      status: {
        state: "answered" as const,
        choice: "allow-address",
        origin: { surface: "matrix", who: "@alice:example.org" },
        at: 3,
      },
    }
    h.answerInquiryWith(() => ({ accepted: true, inquiry: closed }))
    h.keepInquiry(open)
    await h.connection.receive({ kind: "inquiry", inquiry: open })
    await settle()
    const cardIndex = h.api.calls.findIndex(
      (call) =>
        call.method === "send" &&
        String((call.args[2] as Record<string, unknown>).body).includes("Allow mail"),
    )
    expect(cardIndex).toBeGreaterThanOrEqual(0)
    const sent = h.api.calls[cardIndex]
    if (sent === undefined) throw new Error("no card was sent")
    const cardBody = String((sent.args[2] as Record<string, unknown>).body)
    expect(cardBody).toContain("1️⃣ **Allow address**")
    expect(cardBody).toContain("2️⃣ **Deny address**")
    const cardId = `$sent${h.api.calls.slice(0, cardIndex + 1).filter((call) => call.method === "send").length}`
    h.push(
      event({
        eventId: "$r",
        type: "m.reaction",
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: cardId, key: "2️⃣" } },
      }),
    )
    await settle()
    expect(h.inquiryAnswers).toEqual([
      { inquiryId: "inq-1", choice: "deny-address", person: "@alice:example.org" },
    ])
    const second = { ...open, id: "inq-2" }
    h.keepInquiry(second)
    h.answerInquiryWith(() => ({
      accepted: true,
      inquiry: { ...closed, id: "inq-2", choice: "allow-address" },
    }))
    await h.connection.receive({ kind: "inquiry", inquiry: second })
    await settle()
    h.push(event({ eventId: "$a", content: { msgtype: "m.text", body: "!answer 1" } }))
    await settle()
    expect(h.inquiryAnswers).toEqual([
      { inquiryId: "inq-1", choice: "deny-address", person: "@alice:example.org" },
      { inquiryId: "inq-2", choice: "allow-address", person: "@alice:example.org" },
    ])
    h.controller.abort()
  })
})
