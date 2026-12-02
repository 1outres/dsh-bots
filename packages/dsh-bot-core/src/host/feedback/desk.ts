import {
  type FeedbackModel,
  type FeedbackReportView,
  type FeedbackSummary,
  isOpenFeedback,
} from "../../shared/feedback"
import {
  FeedbackDeskError,
  type FeedbackDeskListArgs,
  type FeedbackDeskStatusArgs,
  parseFeedbackDeskArgs,
} from "./desk-args"
import {
  DESK_NOT_AVAILABLE,
  DESK_SESSION_NAMES,
  LIST_DATA_NOTICE,
  noBotText,
  noReportText,
  READ_DATA_NOTICE,
  READ_NEXT_STEP,
} from "./desk-texts"
import type { FeedbackReportRecord } from "./domain"
import type { FeedbackStore } from "./store"
import {
  botNamesOf,
  type FeedbackBot,
  type FeedbackBotNames,
  newestFirst,
  reportViewOf,
  summaryOf,
} from "./views"

export { FeedbackDeskError } from "./desk-args"

export type FeedbackDeskSession =
  | { readonly kind: "root" }
  | { readonly kind: "subagent"; readonly parent: string | undefined }

export interface FeedbackDeskDeps {
  store: Pick<
    FeedbackStore,
    "featureEnabled" | "workspaceEnabled" | "reports" | "get" | "setStatus"
  >
  session(sessionId: string): FeedbackDeskSession | undefined
  workspaceOf(sessionId: string): string | undefined
  bots(): readonly FeedbackBot[]
  readonly maxDepth: number
  now(): number
}

export interface FeedbackDeskRequest {
  readonly sessionId: string
  readonly args: unknown
}

export interface FeedbackDesk {
  available(sessionId: string): boolean
  call(request: FeedbackDeskRequest): Promise<{ readonly text: string }>
}

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

const utc = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`

const times = (count: number) => (count === 1 ? "1 time" : `${count} times`)

const quoted = (text: string) => JSON.stringify(text)

const route = (model: FeedbackModel) => `${model.provider}/${model.model}`

const botText = (bot: FeedbackSummary["bot"]) => (bot.deleted ? `${bot.name} (deleted)` : bot.name)

const namesText = (names: readonly string[]) => (names.length === 0 ? "none" : names.join(", "))

function filterText(args: FeedbackDeskListArgs): string {
  return [
    `status: ${args.status}`,
    ...(args.bot === undefined ? [] : [`bot: ${args.bot}`]),
    ...(args.kind === undefined ? [] : [`kind: ${args.kind}`]),
  ].join(", ")
}

function listLine(summary: FeedbackSummary): string {
  return `- ${summary.id} [${summary.kind}, ${summary.status}] ${botText(summary.bot)}: ${quoted(summary.title)} (${times(summary.occurrences)}, last ${dayOf(summary.lastAt)})`
}

const matchesStatus = (summary: FeedbackSummary, status: FeedbackDeskListArgs["status"]) =>
  status === "all" ||
  (status === "open" ? isOpenFeedback(summary.status) : summary.status === status)

const matchesBot = (summary: FeedbackSummary, bot: string | undefined) =>
  bot === undefined || summary.bot.botId === bot || summary.bot.name === bot

function seenText(report: FeedbackReportView): string {
  return report.occurrences === 1
    ? `Seen once: ${utc(report.createdAt)}.`
    : `Seen ${times(report.occurrences)}: first ${utc(report.createdAt)}, last ${utc(report.lastAt)}.`
}

function readText(report: FeedbackReportView): string {
  const { origin } = report
  const later = report.recent.map((entry) => {
    const head = [
      utc(entry.at),
      DESK_SESSION_NAMES[entry.sessionKind],
      `dsh-bots ${entry.version}`,
      `DSH ${entry.dshVersion}`,
      route(entry.model),
    ].join(", ")
    const workaround =
      entry.workaround === undefined ? "" : `, workaround ${quoted(entry.workaround)}`
    return `- ${head}: happened ${quoted(entry.happened)}${workaround}`
  })
  return [
    `Feedback ${report.id}: ${report.kind}, ${report.status}. Bot: ${botText(report.bot)}.`,
    `Sent from a ${DESK_SESSION_NAMES[origin.sessionKind]} with dsh-bots ${origin.version}, DSH ${origin.dshVersion} and the model ${route(origin.model)}.`,
    seenText(report),
    `Tools: ${namesText(report.tools)}. Connectors: ${namesText(report.connectors)}.`,
    READ_DATA_NOTICE,
    `Title: ${quoted(report.title)}`,
    `Tried: ${quoted(report.tried)}`,
    `Happened: ${quoted(report.happened)}`,
    ...(report.workaround === undefined ? [] : [`Workaround: ${quoted(report.workaround)}`]),
    `Wanted: ${quoted(report.wanted)}`,
    ...(later.length === 0 ? [] : ["Later occurrences, newest first:", ...later]),
    READ_NEXT_STEP,
  ].join("\n")
}

export function createFeedbackDesk(deps: FeedbackDeskDeps): FeedbackDesk {
  const { store } = deps

  const rootOf = (sessionId: string): string | undefined => {
    let current = sessionId
    for (let depth = 0; ; depth += 1) {
      const session = deps.session(current)
      if (session === undefined) return undefined
      if (session.kind === "root") return current
      if (session.parent === undefined || depth >= deps.maxDepth) return undefined
      current = session.parent
    }
  }

  const open = (sessionId: string): boolean => {
    if (!store.featureEnabled()) return false
    const root = rootOf(sessionId)
    if (root === undefined) return false
    const workspaceId = deps.workspaceOf(root)
    return workspaceId !== undefined && store.workspaceEnabled(workspaceId)
  }

  const known = (reportId: string): FeedbackReportRecord => {
    const record = store.get(reportId)
    if (record === undefined) throw new FeedbackDeskError(noReportText(reportId))
    return record
  }

  const list = (names: FeedbackBotNames, args: FeedbackDeskListArgs): string => {
    const summaries = [...store.reports()]
      .sort(newestFirst)
      .map((record) => summaryOf(names, record))
    const bot = args.bot
    if (
      bot !== undefined &&
      !names.has(bot) &&
      ![...names.values()].includes(bot) &&
      !summaries.some((summary) => matchesBot(summary, bot))
    ) {
      throw new FeedbackDeskError(noBotText(bot))
    }
    const shown = summaries.filter(
      (summary) =>
        matchesStatus(summary, args.status) &&
        matchesBot(summary, bot) &&
        (args.kind === undefined || summary.kind === args.kind),
    )
    if (shown.length === 0) return `No bot feedback matches (${filterText(args)}).`
    return [
      `Bot feedback (${filterText(args)}), newest first. ${LIST_DATA_NOTICE}`,
      ...shown.map(listLine),
    ].join("\n")
  }

  const setStatus = async (args: FeedbackDeskStatusArgs): Promise<string> => {
    const before = known(args.id).status
    await store.setStatus(args.id, args.status, deps.now())
    return `Feedback ${args.id} is now ${args.status} (it was ${before}).`
  }

  return {
    available(sessionId) {
      try {
        return open(sessionId)
      } catch {
        return false
      }
    },
    async call(request) {
      let allowed: boolean
      try {
        allowed = open(request.sessionId)
      } catch {
        allowed = false
      }
      if (!allowed) throw new FeedbackDeskError(DESK_NOT_AVAILABLE)
      const args = parseFeedbackDeskArgs(request.args)
      const names = botNamesOf(deps.bots())
      switch (args.action) {
        case "list":
          return { text: list(names, args) }
        case "read":
          return { text: readText(reportViewOf(names, known(args.id))) }
        case "set_status":
          return { text: await setStatus(args) }
      }
    },
  }
}
