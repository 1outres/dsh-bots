import type {
  ConnectorHub,
  InquiryAnswerResult as HubInquiryAnswerResult,
  Inquiry,
  InquiryOrigin,
  ResolvedEntry,
} from "@loutres/dsh-connectors/contract"
import type {
  BotPendingInquiriesResult,
  ChannelInquiryView,
  InquiryAnswerResult,
  InquiryStateView,
} from "../../shared/inquiries"
import { pickSettingText } from "../../shared/settings"
import type { RemoteCaller } from "../approvals/approvals"

export interface InquiryBot {
  readonly id: string
  readonly language?: string
}

export interface InquiryChannel {
  readonly id: string
  readonly name: string
  readonly approvers: ReadonlySet<string>
  readonly signal: AbortSignal
}

export interface InquiryAnswersDeps {
  readonly hub: Pick<ConnectorHub, "inquiries" | "entries" | "accounts" | "catalog" | "targets">
  readonly bots: () => readonly InquiryBot[]
}

export interface InquiryAnswers {
  views(botId: string): readonly ChannelInquiryView[]
  waiting(): Readonly<Record<string, number>>
  open(botId: string): readonly ChannelInquiryView[]
  find(botId: string, inquiryId: string): ChannelInquiryView | undefined
  pendingFor(botId: string, channel: InquiryChannel, person: string): BotPendingInquiriesResult
  fromWeb(
    caller: RemoteCaller | undefined,
    botId: string,
    inquiryId: string,
    choice: unknown,
  ): Promise<InquiryAnswerResult>
  fromChannel(
    botId: string,
    channel: InquiryChannel,
    person: string,
    inquiryId: string,
    choice: unknown,
  ): Promise<InquiryAnswerResult>
  subscribe(listener: (botId: string, inquiry: ChannelInquiryView) => void): () => void
  changes(listener: () => void): () => void
  dispose(): void
}

const signatureOf = (record: Inquiry) => `${record.updatedAt}:${record.status.state}`

const byCreatedAt = (left: Inquiry, right: Inquiry): number =>
  left.createdAt - right.createdAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)

function statusOf(record: Inquiry): InquiryStateView {
  const { status } = record
  switch (status.state) {
    case "open":
      return { state: "open" }
    case "answered":
      return {
        state: "answered",
        choice: status.answer.choice,
        origin: {
          surface: status.answer.origin.surface,
          ...(status.answer.origin.who === undefined ? {} : { who: status.answer.origin.who }),
        },
        at: status.answer.at,
      }
    case "expired":
      return { state: "expired", at: status.at }
    case "withdrawn":
      return { state: "withdrawn", at: status.at }
  }
}

interface Tracked {
  readonly record: Inquiry
  readonly signature: string
}

export function createInquiryAnswers(deps: InquiryAnswersDeps): InquiryAnswers {
  const tracked = new Map<string, Tracked>()
  const listeners = new Set<(botId: string, inquiry: ChannelInquiryView) => void>()
  const changeListeners = new Set<() => void>()

  const resolvedOf = (botId: string): readonly ResolvedEntry[] | undefined => {
    if (!deps.hub.targets().some((target) => target.kind === "bot" && target.id === botId)) {
      return undefined
    }
    return deps.hub.entries.resolve({ kind: "bot", id: botId }).entries
  }

  const sees = (botId: string, record: Inquiry): boolean => {
    const { entryId, connectionId } = record.context
    if (entryId === undefined && connectionId === undefined) return true
    const entries = resolvedOf(botId)
    if (entries === undefined) return false
    if (entryId !== undefined && entries.some((entry) => entry.entry.id === entryId)) return true
    if (connectionId !== undefined) {
      return entries.some((entry) => entry.values.accounts.includes(connectionId))
    }
    return false
  }

  const connectorNameOf = (bot: InquiryBot, record: Inquiry): string | undefined => {
    const { entryId, connectionId } = record.context
    if (entryId !== undefined) {
      const entry = resolvedOf(bot.id)?.find((candidate) => candidate.entry.id === entryId)
      const connectorId = entry?.entry.connector
      if (connectorId !== undefined) {
        const item = deps.hub.catalog().find((candidate) => candidate.id === connectorId)
        if (item !== undefined) return pickSettingText(item.name, bot.language)
      }
    }
    if (connectionId !== undefined) {
      const connection = deps.hub.accounts
        .connections()
        .find((candidate) => candidate.id === connectionId)
      if (connection !== undefined) {
        const names = connection.services.flatMap((service) => {
          const item = deps.hub.catalog().find((candidate) => candidate.id === service)
          return item === undefined ? [] : [pickSettingText(item.name, bot.language)]
        })
        if (names.length > 0) return [...new Set(names)].join(" · ")
      }
    }
    return undefined
  }

  const viewOf = (bot: InquiryBot, record: Inquiry): ChannelInquiryView => {
    const connector = connectorNameOf(bot, record)
    const connection =
      record.context.connectionId === undefined
        ? undefined
        : deps.hub.accounts
            .connections()
            .find((candidate) => candidate.id === record.context.connectionId)
    return {
      id: record.id,
      title: pickSettingText(record.title, bot.language),
      body: record.body,
      choices: record.choices.map((choice) => ({
        id: choice.id,
        label: pickSettingText(choice.label, bot.language),
        tone: choice.tone,
      })),
      ...(connector === undefined ? {} : { connector }),
      ...(connection === undefined ? {} : { account: connection.label }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      expiresAt: record.expiresAt,
      status: statusOf(record),
    }
  }

  const botOf = (botId: string): InquiryBot | undefined =>
    deps.bots().find((bot) => bot.id === botId)

  const visible = (botId: string): readonly Inquiry[] =>
    [...tracked.values()]
      .map((entry) => entry.record)
      .filter((record) => sees(botId, record))
      .sort(byCreatedAt)

  const openOf = (botId: string): readonly ChannelInquiryView[] => {
    const bot = botOf(botId)
    if (bot === undefined) return []
    return visible(botId)
      .filter((record) => record.status.state === "open")
      .map((record) => viewOf(bot, record))
  }

  const publishChanged = (record: Inquiry) => {
    for (const bot of deps.bots()) {
      if (!sees(bot.id, record)) continue
      const view = viewOf(bot, record)
      for (const listener of [...listeners]) listener(bot.id, view)
    }
  }

  const sync = () => {
    let changed = false
    const open = deps.hub.inquiries.open()
    const openIds = new Set(open.map((record) => record.id))
    for (const record of open) {
      const signature = signatureOf(record)
      const known = tracked.get(record.id)
      if (known?.signature === signature) continue
      tracked.set(record.id, { record, signature })
      changed = true
      publishChanged(record)
    }
    for (const [id, known] of [...tracked]) {
      if (openIds.has(id)) continue
      const record = deps.hub.inquiries.get(id)
      if (record === undefined) {
        tracked.delete(id)
        changed = true
        continue
      }
      const signature = signatureOf(record)
      if (known.signature === signature) continue
      tracked.set(id, { record, signature })
      changed = true
      publishChanged(record)
    }
    if (changed) for (const listener of [...changeListeners]) listener()
  }

  for (const record of deps.hub.inquiries.open()) {
    tracked.set(record.id, { record, signature: signatureOf(record) })
  }
  const off = deps.hub.inquiries.subscribe(sync)

  const answerAs = async (
    bot: InquiryBot,
    record: Inquiry,
    choice: unknown,
    origin: InquiryOrigin,
  ): Promise<InquiryAnswerResult> => {
    if (typeof choice !== "string") return { accepted: false, reason: "unknown-choice" }
    const result: HubInquiryAnswerResult = await deps.hub.inquiries.answer(
      record.id,
      choice,
      origin,
    )
    if (result.ok) {
      return { accepted: true, inquiry: viewOf(bot, result.inquiry) }
    }
    switch (result.reason) {
      case "not-found":
        return { accepted: false, reason: "not-found" }
      case "unknown-choice":
        return { accepted: false, reason: "unknown-choice" }
      case "no-owner":
        return { accepted: false, reason: "no-owner" }
      case "closed": {
        const current = deps.hub.inquiries.get(record.id)
        if (current === undefined) return { accepted: false, reason: "not-found" }
        return { accepted: false, reason: "closed", inquiry: viewOf(bot, current) }
      }
    }
  }

  return {
    views(botId) {
      const bot = botOf(botId)
      if (bot === undefined) return []
      return visible(botId).map((record) => viewOf(bot, record))
    },
    waiting() {
      const counts: Record<string, number> = {}
      for (const bot of deps.bots()) {
        const count = visible(bot.id).filter((record) => record.status.state === "open").length
        if (count > 0) counts[bot.id] = count
      }
      return counts
    },
    open(botId) {
      return openOf(botId)
    },
    find(botId, inquiryId) {
      const bot = botOf(botId)
      if (bot === undefined) return undefined
      const record = tracked.get(inquiryId)?.record
      return record === undefined || !sees(botId, record) ? undefined : viewOf(bot, record)
    },
    pendingFor(botId, channel, person) {
      if (channel.signal.aborted) return { ok: false, reason: "closed" }
      if (!channel.approvers.has(person)) return { ok: false, reason: "not-approver" }
      return { ok: true, inquiries: openOf(botId) }
    },
    async fromWeb(caller, botId, inquiryId, choice) {
      if (caller?.kind !== "owner") return { accepted: false, reason: "not-approver" }
      const bot = botOf(botId)
      if (bot === undefined) return { accepted: false, reason: "not-found" }
      const record = deps.hub.inquiries.get(inquiryId)
      if (record === undefined || !sees(botId, record)) {
        return { accepted: false, reason: "not-found" }
      }
      return answerAs(bot, record, choice, { surface: "web" })
    },
    async fromChannel(botId, channel, person, inquiryId, choice) {
      if (channel.signal.aborted) return { accepted: false, reason: "closing" }
      if (!channel.approvers.has(person)) return { accepted: false, reason: "not-approver" }
      const bot = botOf(botId)
      if (bot === undefined) return { accepted: false, reason: "not-found" }
      const record = deps.hub.inquiries.get(inquiryId)
      if (record === undefined || !sees(botId, record)) {
        return { accepted: false, reason: "not-found" }
      }
      return answerAs(bot, record, choice, {
        surface: channel.id,
        who: person,
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    changes(listener) {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    },
    dispose() {
      off()
      listeners.clear()
      changeListeners.clear()
    },
  }
}
