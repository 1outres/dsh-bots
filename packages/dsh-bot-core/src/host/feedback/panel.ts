import {
  type BotFeedbackView,
  type FeedbackReportView,
  type FeedbackStatus,
  isFeedbackStatus,
  isOpenFeedback,
} from "../../shared/feedback"
import type { RemoteCaller } from "../connectors/approvals"
import type { FeedbackReportRecord } from "./domain"
import type { FeedbackStore } from "./store"
import { unknownReportText } from "./texts"
import {
  botNamesOf,
  type FeedbackBot,
  newestFirst,
  reportViewOf,
  STATUS_CHOICES,
  summaryOf,
} from "./views"

export type FeedbackPanelBot = FeedbackBot

export interface FeedbackPanelWorkspace {
  readonly id: string
  readonly title: string
  readonly path: string
}

export interface FeedbackPanelDeps {
  store: FeedbackStore
  bots(): readonly FeedbackPanelBot[]
  onBots(listener: () => void): () => void
  workspaces(): readonly FeedbackPanelWorkspace[]
  onWorkspaces(listener: () => void): () => void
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
  setWorkspaceEnabled(
    caller: RemoteCaller | undefined,
    workspaceId: unknown,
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
  if (!isFeedbackStatus(value)) throw new Error(STATUS_CHOICES)
  return value
}

export function createFeedbackPanel(deps: FeedbackPanelDeps): FeedbackPanel {
  const { store } = deps
  const viewOf = (): BotFeedbackView => {
    const names = botNamesOf(deps.bots())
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
      workspaces: deps.workspaces().map((workspace) => ({
        workspaceId: workspace.id,
        title: workspace.title,
        path: workspace.path,
        enabled: store.workspaceEnabled(workspace.id),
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
      return reportViewOf(botNamesOf(deps.bots()), known(reportIdOf(reportId)))
    },
    async setFeatureEnabled(caller, enabled) {
      requireOwner(caller)
      await store.setFeatureEnabled(switchOf(enabled))
      return viewOf()
    },
    async setEnabled(caller, botId, enabled) {
      requireOwner(caller)
      if (typeof botId !== "string" || !deps.bots().some((bot) => bot.id === botId)) {
        throw new Error(`there is no bot "${String(botId)}"`)
      }
      await store.setEnabled(botId, switchOf(enabled))
      return viewOf()
    },
    async setWorkspaceEnabled(caller, workspaceId, enabled) {
      requireOwner(caller)
      if (
        typeof workspaceId !== "string" ||
        !deps.workspaces().some((workspace) => workspace.id === workspaceId)
      ) {
        throw new Error(`there is no Workspace "${String(workspaceId)}"`)
      }
      await store.setWorkspaceEnabled(workspaceId, switchOf(enabled))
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
      const offWorkspaces = deps.onWorkspaces(listener)
      return () => {
        offStore()
        offBots()
        offWorkspaces()
      }
    },
  }
}
