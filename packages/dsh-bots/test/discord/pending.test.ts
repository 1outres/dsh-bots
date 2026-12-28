import type { ConnectorActionView } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { digestEmbed, messageUrl } from "../../src/discord/host/actions/digest"
import { createActionPresenter } from "../../src/discord/host/actions/presenter"
import { openApprovalRecords, purgeApprovalRecords } from "../../src/discord/host/actions/records"
import { createDiscordBridge } from "../../src/discord/host/bridge"
import type { DiscordSessionEvents } from "../../src/discord/host/connection"
import type {
  DiscordActions,
  DiscordCommandResponse,
  DiscordOutgoingMessage,
  DiscordPinOutcome,
} from "../../src/discord/host/discord"
import type { DiscordSettings } from "../../src/discord/host/fields"
import { atHome, homeOf } from "../../src/discord/host/home"
import { createHomeTarget } from "../../src/discord/host/home-target"
import { openIncidentNotices } from "../../src/discord/host/incidents/records"
import { openInquiryCards } from "../../src/discord/host/inquiries/records"
import { openProfileRecords } from "../../src/discord/host/profile/records"
import { createSerialQueue } from "../../src/discord/host/queue"
import {
  ALLOWED,
  CHANNEL_SETTINGS,
  DM_SETTINGS,
  fakeActions,
  fakeLink,
  GUILD,
  HOME_CHANNEL,
  manualClock,
  memoryApprovalTables,
  memoryTable,
  OTHER,
  settle,
} from "./support"

const pending = (
  id: string,
  overrides: Partial<ConnectorActionView> = {},
): ConnectorActionView => ({
  id,
  botId: "b1",
  connector: { id: "mail", name: "Mail" },
  tool: "send",
  toolName: "mail_send",
  args: {},
  preview: { title: `Send [mail] ${id}?`, fields: [] },
  createdAt: 1_700_000_000_000,
  expiresAt: 1_700_003_600_000,
  status: { state: "pending" },
  ...overrides,
})

describe("pending approvals list", () => {
  it("lists one line per action, linking to its card, in the notice language", () => {
    const card = { guildId: null, channelId: "dm-1", messageId: "m-9" }
    const en = digestEmbed("Aide", [{ action: pending("a1"), card }], "en")
    expect(en.title).toBe("📋 Pending approvals of Aide (1)")
    expect(en.description).toBe(
      [
        `1. [Send \\[mail\\] a1?](${messageUrl(card)}) — Mail · \`mail_send\` · expires <t:1700003600:R>`,
        "-# Oldest first. A title opens its card, with Approve and Reject.",
      ].join("\n"),
    )
    expect(messageUrl(card)).toBe("https://discord.com/channels/@me/dm-1/m-9")
    expect(messageUrl({ ...card, guildId: GUILD })).toBe(
      `https://discord.com/channels/${GUILD}/dm-1/m-9`,
    )
    const ja = digestEmbed("Aide", [{ action: pending("a1"), card: undefined }], "ja")
    expect(ja.title).toBe("📋 Aide の承認待ち（1 件）")
    expect(ja.description).toContain("1. **Send \\[mail\\] a1?** — Mail · `mail_send` · 期限 <t:")
  })

  it("says there is none", () => {
    expect(digestEmbed("Aide", [], "en")).toEqual({
      title: "📋 Pending approvals of Aide (0)",
      description: "No pending approvals.",
    })
    expect(digestEmbed("Aide", [], "ja").description).toBe("承認待ちはありません。")
  })

  it("keeps within Discord's limit, the oldest first, and counts the rest", () => {
    const entries = Array.from({ length: 80 }, (_, index) => ({
      action: pending(`a${index}`, { preview: { title: "x".repeat(300), fields: [] } }),
      card: { guildId: null, channelId: "300000000000000001", messageId: `40000000000000${index}` },
    }))
    const embed = digestEmbed("Aide", entries, "ja")
    const description = embed.description ?? ""
    expect(description.length).toBeLessThanOrEqual(4096)
    expect(embed.title).toBe("📋 Aide の承認待ち（80 件）")
    expect(description.startsWith("1. [")).toBe(true)
    const shown = description.split("\n").filter((line) => /^\d+\. /.test(line)).length
    expect(shown).toBeGreaterThan(5)
    expect(description).toContain(
      `…ほか ${80 - shown} 件（Web UI のボットの画面ですべて確認できます）`,
    )
  })
})

function setup(
  options: {
    settings?: DiscordSettings
    pin?: () => Promise<DiscordPinOutcome>
    tables?: ReturnType<typeof memoryApprovalTables>
    actions?: Partial<DiscordActions>
  } = {},
) {
  const settings = { ...(options.settings ?? DM_SETTINGS), language: "ja" }
  const link = fakeLink(settings)
  const sent: { channelId: string; message: DiscordOutgoingMessage }[] = []
  const { actions, calls } = fakeActions({
    ...(options.pin === undefined ? {} : { pin: options.pin }),
    ...options.actions,
  })
  const send = actions.send
  actions.send = async (channelId, message) => {
    sent.push({ channelId, message })
    return send(channelId, message)
  }
  const tables = options.tables ?? memoryApprovalTables()
  const warnings: string[] = []
  const home = homeOf(settings)
  const presenter = createActionPresenter({
    link: link.link,
    actions,
    records: openApprovalRecords(tables, "b1"),
    home: createHomeTarget(home, actions.openDm),
    atHome: (place) => atHome(home, place),
    locale: "ja",
    self: "discord",
    outbound: createSerialQueue(),
    closed: () => false,
    warn: (message) => warnings.push(message),
  })
  const emit = (view: ConnectorActionView) => {
    link.keep(view)
    return presenter.received(view)
  }
  const lists = () => sent.filter((entry) => entry.message.content === "")
  return { link, calls, presenter, tables, warnings, emit, lists }
}

describe("pending approvals list at the home", () => {
  it("posts one list in the home channel, pins it once, and edits it as actions come and go", async () => {
    const { calls, presenter, emit, lists, tables } = setup({ settings: CHANNEL_SETTINGS })
    await presenter.start()
    expect(
      lists().map((entry) => [entry.channelId, entry.message.embeds?.[0]?.description]),
    ).toEqual([[HOME_CHANNEL, "承認待ちはありません。"]])
    expect(calls.filter((call) => call.startsWith("pin"))).toHaveLength(1)
    expect([...tables.digests.map.values()].map((digest) => digest.pin)).toEqual(["pinned"])
    await emit(pending("a1"))
    await emit(pending("a1", { status: { state: "expired", finishedAt: 2 } }))
    expect(lists()).toHaveLength(1)
    expect(calls.filter((call) => call.startsWith("pin"))).toHaveLength(1)
    const digestId = [...tables.digests.map.values()][0]?.messageId
    const edits = calls.filter((call) => call === `edit ${HOME_CHANNEL} ${digestId} `)
    expect(edits).toHaveLength(2)
  })

  it("links each line to the action's card at the home", async () => {
    const { presenter, emit, tables } = setup({ settings: CHANNEL_SETTINGS })
    await presenter.start()
    await emit(pending("a1"))
    const card = [...tables.cards.map.values()][0]
    const answer = await presenter.pending(ALLOWED, "en-US")
    expect(answer.ephemeral).toBe(true)
    expect(answer.embeds?.[0]?.description).toContain(
      `(https://discord.com/channels/${GUILD}/${HOME_CHANNEL}/${card?.messageId})`,
    )
  })

  it("keeps the list up to date unpinned when Discord refuses the pin, and tries once", async () => {
    let pins = 0
    const { presenter, emit, warnings, tables, lists } = setup({
      pin: async () => {
        pins += 1
        return "full"
      },
    })
    await presenter.start()
    await emit(pending("a1"))
    expect(pins).toBe(1)
    expect(warnings).toEqual([expect.stringContaining("refused to pin")])
    expect([...tables.digests.map.values()][0]?.pin).toBe("abandoned")
    expect(lists()).toHaveLength(1)
  })

  it("gives the pin up on an unexpected failure too", async () => {
    const { presenter, warnings, tables } = setup({
      pin: async () => {
        throw new Error("network down")
      },
    })
    await presenter.start()
    expect(warnings).toEqual([expect.stringContaining("network down")])
    expect([...tables.digests.map.values()][0]?.pin).toBe("abandoned")
  })

  it("posts and pins the list again when it was deleted in Discord", async () => {
    const tables = memoryApprovalTables()
    await setup({ tables }).presenter.start()
    const second = setup({
      tables,
      actions: {
        async edit() {
          return "missing"
        },
      },
    })
    await second.presenter.start()
    expect(second.lists()).toHaveLength(1)
    expect(second.calls.filter((call) => call.startsWith("pin"))).toHaveLength(1)
    expect(tables.digests.map.size).toBe(1)
  })

  it("edits the same list after a reconnection, and pins a list whose pin was never tried", async () => {
    const tables = memoryApprovalTables()
    await tables.digests.put("b1", {
      botId: "b1",
      channelId: `dm-${ALLOWED}`,
      messageId: "m-list",
      pin: "due",
    })
    const { presenter, lists, calls } = setup({ tables })
    await presenter.start()
    expect(lists()).toEqual([])
    expect(calls).toEqual([
      `openDm ${ALLOWED}`,
      `edit dm-${ALLOWED} m-list `,
      `pin dm-${ALLOWED} m-list`,
    ])
  })

  it("posts no list when the home cannot be written, and warns", async () => {
    const { presenter, warnings, tables } = setup({
      actions: {
        async send() {
          throw new Error("Cannot send messages to this user")
        },
      },
    })
    await presenter.start()
    expect(warnings).toEqual([expect.stringContaining("Cannot send messages to this user")])
    expect(tables.digests.map.size).toBe(0)
  })
})

describe("stored approval records", () => {
  it("drop only the records of bots that are gone", async () => {
    const tables = memoryApprovalTables()
    for (const botId of ["kept", "gone"]) {
      const records = openApprovalRecords(tables, botId)
      await records.saveCard({ actionId: "a1", channelId: "c", messageId: "m" })
      await records.saveDigest({ channelId: "c", messageId: "d", pin: "pinned" })
    }
    await purgeApprovalRecords(tables, (botId) => botId === "kept")
    expect([...tables.cards.map.keys()]).toEqual(["kept:a1"])
    expect([...tables.digests.map.keys()]).toEqual(["kept"])
    expect(openApprovalRecords(tables, "kept").cards()).toMatchObject([{ botId: "kept" }])
  })
})

describe("/pending", () => {
  function bridge(approvers: readonly string[]) {
    const settings = { ...CHANNEL_SETTINGS, approvers }
    const link = fakeLink(settings)
    const { actions } = fakeActions()
    let events: DiscordSessionEvents | undefined
    createDiscordBridge({
      link: link.link,
      home: homeOf(settings),
      adopt: async () => {},
      channelId: "discord",
      connect(supplied) {
        events = supplied
        return { ...actions, async close() {} }
      },
      scheduler: manualClock().scheduler,
      fetch: async () => ({ ok: false, status: 404, body: (async function* () {})() }),
      records: openApprovalRecords(memoryApprovalTables(), "b1"),
      incidents: openIncidentNotices(memoryTable(), "b1"),
      profiles: openProfileRecords(memoryTable(), "b1"),
      inquiries: openInquiryCards(memoryTable(), "b1"),
      warn: () => {},
    })
    events?.ready({ id: "self", username: "bot", tag: "bot" })
    const ask = async (userId: string, locale = "en-US") => {
      const responses: DiscordCommandResponse[] = []
      events?.command({
        name: "pending",
        userId,
        guildId: GUILD,
        channelId: HOME_CHANNEL,
        locale,
        async respond(response) {
          responses.push(response)
        },
      })
      await settle()
      return responses
    }
    return { link, ask }
  }

  it("answers an owner privately with the list in the home channel", async () => {
    const { link, ask } = bridge([OTHER])
    link.keep(pending("a1"))
    const [answer] = await ask(OTHER, "ja")
    expect(answer?.ephemeral).toBe(true)
    expect(answer?.embeds?.[0]?.title).toBe("📋 Bot の承認待ち（1 件）")
    expect(answer?.embeds?.[0]?.description).toContain("Send \\[mail\\] a1?")
    expect(link.commands).toEqual([])
  })

  it("shows nothing of the actions to anyone else", async () => {
    const { link, ask } = bridge([OTHER])
    link.keep(pending("a1"))
    const [answer] = await ask(ALLOWED, "ja")
    expect(answer).toEqual({
      content: expect.stringContaining("承認待ちの操作を見られるのは") as unknown as string,
      ephemeral: true,
    })
    expect(JSON.stringify(answer)).not.toContain("a1")
  })
})
