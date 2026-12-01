import {
  type BotFeedbackView,
  FEEDBACK_STATUSES,
  type FeedbackBotRef,
  type FeedbackReportView,
  type FeedbackStatus,
  type FeedbackSummary,
  isOpenFeedback,
} from "../../shared/feedback"
import type { RemoteCaller } from "../connectors/approvals"
import type { FeedbackReportRecord } from "./domain"
import type { FeedbackStore } from "./store"
import { unknownReportText } from "./texts"

export interface FeedbackPanelBot {
  readonly id: string
  readonly name: string
}

export interface FeedbackPanelDeps {
  store: FeedbackStore
  bots(): readonly FeedbackPanelBot[]
  onBots(listener: () => void): () => void
  now(): number
}

export interface FeedbackPanel {
  view(caller: RemoteCaller | undefined): BotFeedbackView
  report(caller: RemoteCaller | undefined, reportId: unknown): FeedbackReportView
  setFeatureEnabled(caller: RemoteCaller | undefined, enabled: unknown): Promise<BotFeedbackView>
  setEnabled(
    caller: RemoteCaller | undefined,
    botId: unknown,
    enabled: unknown,
  ): Promise<BotFeedbackView>
  setStatus(
    caller: RemoteCaller | undefined,
    reportId: unknown,
    status: unknown,
  ): Promise<BotFeedbackView>
  deleteReport(caller: RemoteCaller | undefined, reportId: unknown): Promise<BotFeedbackView>
  subscribe(listener: () => void): () => void
}

type BotNames = ReadonlyMap<string, string>

function requireOwner(caller: RemoteCaller | undefined): void {
  if (caller?.kind !== "owner") {
    throw new Error("only the owner of this DSH reads and manages feedback")
  }
}

function switchOf(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("enabled must be true or false")
  return value
}

function reportIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") throw new Error("the report id must be text")
  return value
}

function statusOf(value: unknown): FeedbackStatus {
  if (typeof value !== "string" || !(FEEDBACK_STATUSES as readonly string[]).includes(value)) {
    throw new Error(`status must be one of ${FEEDBACK_STATUSES.join(", ")}`)
  }
  return value as FeedbackStatus
}

const newestFirst = (left: FeedbackReportRecord, right: FeedbackReportRecord) =>
  right.lastAt - left.lastAt || (left.id < right.id ? 1 : -1)

function botRefOf(names: BotNames, record: FeedbackReportRecord): FeedbackBotRef {
  const name = names.get(record.botId)
  return name === undefined
    ? { botId: record.botId, name: record.botName, deleted: true }
    : { botId: record.botId, name, deleted: false }
}

function summaryOf(names: BotNames, record: FeedbackReportRecord): FeedbackSummary {
  return {
    id: record.id,
    bot: botRefOf(names, record),
    kind: record.kind,
    status: record.status,
    title: record.title,
    occurrences: record.occurrences,
    createdAt: record.createdAt,
    lastAt: record.lastAt,
    sessionKind: record.origin.sessionKind,
  }
}

function reportViewOf(names: BotNames, record: FeedbackReportRecord): FeedbackReportView {
  const { botId: _botId, botName: _botName, ...rest } = record
  return { ...rest, bot: botRefOf(names, record) }
}

export function createFeedbackPanel(deps: FeedbackPanelDeps): FeedbackPanel {
  const { store } = deps
  const botNames = (): BotNames => new Map(deps.bots().map((bot) => [bot.id, bot.name]))
  const viewOf = (): BotFeedbackView => {
    const names = botNames()
    const reports = [...store.reports()].sort(newestFirst)
    return {
      enabled: store.featureEnabled(),
      bots: deps.bots().map((bot) => ({
        botId: bot.id,
        name: bot.name,
        enabled: store.enabled(bot.id),
        open: reports.filter((report) => report.botId === bot.id && isOpenFeedback(report.status))
          .length,
      })),
      reports: reports.map((record) => summaryOf(names, record)),
    }
  }
  const known = (reportId: string): FeedbackReportRecord => {
    const record = store.get(reportId)
    if (record === undefined) throw new Error(unknownReportText(reportId))
    return record
  }
  return {
    view(caller) {
      requireOwner(caller)
      return viewOf()
    },
    report(caller, reportId) {
      requireOwner(caller)
      return reportViewOf(botNames(), known(reportIdOf(reportId)))
    },
    async setFeatureEnabled(caller, enabled) {
      requireOwner(caller)
      await store.setFeatureEnabled(switchOf(enabled))
      return viewOf()
    },
    async setEnabled(caller, botId, enabled) {
      requireOwner(caller)
      if (typeof botId !== "string" || !botNames().has(botId)) {
        throw new Error(`there is no bot "${String(botId)}"`)
      }
      await store.setEnabled(botId, switchOf(enabled))
      return viewOf()
    },
    async setStatus(caller, reportId, status) {
      requireOwner(caller)
      const id = reportIdOf(reportId)
      const next = statusOf(status)
      known(id)
      await store.setStatus(id, next, deps.now())
      return viewOf()
    },
    async deleteReport(caller, reportId) {
      requireOwner(caller)
      const id = reportIdOf(reportId)
      known(id)
      await store.delete(id)
      return viewOf()
    },
    subscribe(listener) {
      const offStore = store.subscribe(listener)
      const offBots = deps.onBots(listener)
      return () => {
        offStore()
        offBots()
      }
    },
  }
}
