import type { ChannelInquiryView } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { openApprovalRecords } from "../../src/discord/host/actions/records"
import { createDiscordBridge } from "../../src/discord/host/bridge"
import type { DiscordSessionEvents } from "../../src/discord/host/connection"
import type { DiscordComponentPress, DiscordMessageEdit } from "../../src/discord/host/discord"
import { homeOf } from "../../src/discord/host/home"
import { openIncidentNotices } from "../../src/discord/host/incidents/records"
import {
  decodeInquiryCustomId,
  encodeInquiryCustomId,
} from "../../src/discord/host/inquiries/custom-id"
import type { InquiryCardRecord } from "../../src/discord/host/inquiries/domain"
import { createInquiryPresenter } from "../../src/discord/host/inquiries/presenter"
import { openInquiryCards } from "../../src/discord/host/inquiries/records"
import { renderInquiryCard } from "../../src/discord/host/inquiries/render"
import { openProfileRecords } from "../../src/discord/host/profile/records"
import { createSerialQueue } from "../../src/discord/host/queue"
import {
  ALLOWED,
  fakeActions,
  fakeLink,
  HOME_CHANNEL,
  manualClock,
  memoryApprovalTables,
  memoryTable,
  OTHER,
  settle,
} from "./support"

const inquiry = (overrides: Partial<ChannelInquiryView> = {}): ChannelInquiryView => ({
  id: "inq-1",
  title: "Allow mail from cy@gmail.com?",
  body: "2 message(s) from cy@gmail.com are waiting for your decision.",
  choices: [
    { id: "allow-address", label: "Allow address", tone: "allow" },
    { id: "deny-address", label: "Deny address", tone: "deny" },
    { id: "ask-later", label: "Ask later", tone: "neutral" },
  ],
  connector: "Gmail",
  account: "alice@example.com",
  createdAt: 1_000,
  updatedAt: 1_000,
  expiresAt: 2_000_000,
  status: { state: "open" },
  ...overrides,
})

describe("questions in Discord", () => {
  it("round-trips every choice through a custom id and refuses others", () => {
    expect(decodeInquiryCustomId(encodeInquiryCustomId("inq-1", "allow-address"))).toEqual({
      inquiryId: "inq-1",
      choice: "allow-address",
    })
    expect(decodeInquiryCustomId("dshq:inq-1:Bad Choice")).toBeUndefined()
    expect(decodeInquiryCustomId("dshs:inq-1:aa")).toBeUndefined()
    expect(decodeInquiryCustomId("dshc:act-1:a")).toBeUndefined()
  })

  it("renders the title, body and choices with their tones, and no buttons once closed", () => {
    const card = renderInquiryCard(inquiry(), "discord", "en")
    expect(card.content).toContain("⏳")
    expect(card.embeds?.[0]).toMatchObject({
      title: "Allow mail from cy@gmail.com?",
      description: expect.stringContaining("Gmail · alice\\@example.com"),
    })
    const buttons = (card.components[0] ?? []).map((item) => ({
      label: item.kind === "button" ? item.label : undefined,
      style: item.kind === "button" ? item.style : undefined,
      customId: item.kind === "button" ? item.customId : undefined,
    }))
    expect(buttons).toEqual([
      { label: "Allow address", style: "success", customId: "dshq:inq-1:allow-address" },
      { label: "Deny address", style: "danger", customId: "dshq:inq-1:deny-address" },
      { label: "Ask later", style: "secondary", customId: "dshq:inq-1:ask-later" },
    ])
    const answered = renderInquiryCard(
      inquiry({
        choices: [
          { id: "allow-address", label: "アドレスを許可", tone: "allow" },
          { id: "deny-address", label: "アドレスを拒否", tone: "deny" },
        ],
        status: {
          state: "answered",
          choice: "deny-address",
          origin: { surface: "discord", who: "42" },
          at: 2_000_000,
        },
      }),
      "discord",
      "ja",
    )
    expect(answered.components).toEqual([])
    expect(answered.content).toBe("🚫 <@42> が Discord でアドレスを拒否。")
  })

  it("posts a card for a new question, takes the owner's button press, and shows the answer", async () => {
    const cards = memoryTable<InquiryCardRecord>()
    const clock = manualClock()
    const settings = { token: "tok", home: "dm", approvers: [ALLOWED], language: "" }
    const link = fakeLink(settings)
    const { actions, calls } = fakeActions()
    let events: DiscordSessionEvents | undefined
    const updates: DiscordMessageEdit[] = []
    const replies: string[] = []
    const connection = createDiscordBridge({
      link: link.link,
      home: homeOf(settings),
      adopt: async () => {},
      channelId: "discord",
      connect(supplied) {
        events = supplied
        return { ...actions, async close() {} }
      },
      scheduler: clock.scheduler,
      fetch: async () => ({
        ok: true,
        status: 200,
        body: (async function* () {
          yield new Uint8Array([0])
        })(),
      }),
      records: openApprovalRecords(memoryApprovalTables(), "b1"),
      incidents: openIncidentNotices(memoryTable(), "b1"),
      profiles: openProfileRecords(memoryTable(), "b1"),
      inquiries: openInquiryCards(cards, "b1"),
      warn: () => {},
    })
    events?.ready({ id: "self", username: "bot", tag: "bot" })
    link.keepInquiries(inquiry())
    await connection.receive({ kind: "inquiry", inquiry: inquiry() })
    await settle()
    expect(calls.some((call) => call.startsWith("send "))).toBe(true)
    const [record] = [...cards.map.values()]
    if (record === undefined) throw new Error("no card was saved")
    const closed = inquiry({
      status: {
        state: "answered",
        choice: "allow-address",
        origin: { surface: "discord", who: ALLOWED },
        at: 2_000_000,
      },
    })
    link.answerInquiryWith(() => ({ accepted: true, inquiry: closed }))
    const press: DiscordComponentPress = {
      userId: ALLOWED,
      guildId: null,
      locale: "en-US",
      channelId: HOME_CHANNEL,
      customId: "dshq:inq-1:allow-address",
      messageId: record.messageId,
      values: [],
      update: async (message) => void updates.push(message),
      reply: async (response) => void replies.push(response.content),
      showModal: async () => {},
    }
    events?.component(press)
    await settle()
    expect(link.inquiryAnswers).toEqual([
      { inquiryId: "inq-1", choice: "allow-address", person: ALLOWED },
    ])
    expect(updates[0]?.components).toEqual([])
    expect(updates[0]?.content).toContain("✅")
    expect(replies).toEqual([])
    expect(cards.map.size).toBe(0)
  })

  it("refuses a press by someone who is not an owner", async () => {
    const cards = memoryTable<InquiryCardRecord>()
    const link = fakeLink({ token: "tok", home: "dm", approvers: [ALLOWED], language: "" })
    link.answerInquiryWith(() => ({ accepted: false, reason: "not-approver" }))
    const { actions } = fakeActions()
    const replies: string[] = []
    const presenter = createInquiryPresenter({
      link: link.link,
      actions,
      cards: openInquiryCards(cards, "b1"),
      home: { channel: async () => ({ channelId: "dm", guildId: null }), learn: () => {} },
      atHome: () => true,
      locale: "en",
      self: "discord",
      outbound: createSerialQueue(),
      closed: () => false,
      warn: () => {},
    })
    link.keepInquiries(inquiry())
    await presenter.received(inquiry())
    const [record] = [...cards.map.values()]
    if (record === undefined) throw new Error("no card was saved")
    await presenter.press({
      userId: OTHER,
      guildId: null,
      locale: "en-US",
      channelId: "dm",
      customId: "dshq:inq-1:allow-address",
      messageId: record.messageId,
      values: [],
      update: async () => {},
      reply: async (response) => void replies.push(response.content),
      showModal: async () => {},
    })
    expect(link.inquiryAnswers).toEqual([
      { inquiryId: "inq-1", choice: "allow-address", person: OTHER },
    ])
    expect(replies[0]).toContain("Only the bot's owners can answer")
  })
})
