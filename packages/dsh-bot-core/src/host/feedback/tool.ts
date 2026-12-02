import type { BotSessionKind } from "../../internal"
import {
  FEEDBACK_LIMITS,
  type FeedbackModel,
  isOpenFeedback,
  offersFeedback,
} from "../../shared/feedback"
import { isWorkingSession, type WorkingSessionKind } from "../../shared/sessions"
import { createKeyedSerial } from "../serial"
import {
  type FeedbackAppendArgs,
  type FeedbackReportArgs,
  FeedbackToolError,
  parseFeedbackArgs,
} from "./args"
import type { FeedbackReportRecord, FeedbackSourceRecord } from "./domain"
import { type FeedbackStore, FeedbackStoreError } from "./store"
import { feedbackActive } from "./switches"
import { NOT_AVAILABLE, notOpenText } from "./texts"

export { FeedbackToolError } from "./args"

export interface FeedbackToolDeps {
  sealed(botId: string, token: string): boolean
  kind(botId: string, agentId: string): BotSessionKind | undefined
  route(agentId: string): FeedbackModel | undefined
  botName(botId: string): string | undefined
  connector(connectorId: string): boolean
  store: Pick<FeedbackStore, "featureEnabled" | "enabled" | "reports" | "add" | "addOccurrence">
  readonly version: string
  readonly dshVersion: string
  newId(): string
  now(): number
}

export interface FeedbackToolRequest {
  readonly agentId: string
  readonly args: unknown
}

export interface FeedbackTool {
  available(botId: string, token: string, agentId: string): boolean
  call(
    botId: string,
    token: string,
    request: FeedbackToolRequest,
  ): Promise<{ readonly text: string }>
}

const newestFirst = (left: FeedbackReportRecord, right: FeedbackReportRecord) =>
  right.lastAt - left.lastAt || (left.id < right.id ? 1 : -1)

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

const times = (count: number) => (count === 1 ? "1 time" : `${count} times`)

function listLine(report: FeedbackReportRecord): string {
  const status = report.status === "acknowledged" ? "acknowledged by your owner" : report.status
  return `- ${report.id} [${report.kind}, ${status}] ${report.title} (${times(report.occurrences)}, last ${dayOf(report.lastAt)})`
}

export function createFeedbackTool(deps: FeedbackToolDeps): FeedbackTool {
  const lines = createKeyedSerial<string>()

  const sessionKindOf = (botId: string, token: string, agentId: string): BotSessionKind => {
    if (!deps.sealed(botId, token)) {
      throw new Error(
        `bot-core: this preset revision of bot "${botId}" was not registered by this bot-core`,
      )
    }
    const kind = deps.kind(botId, agentId)
    if (kind === undefined) {
      throw new Error(`bot-core: Agent "${agentId}" does not run a session of bot "${botId}"`)
    }
    return kind
  }

  const sourceOf = (agentId: string, sessionKind: WorkingSessionKind): FeedbackSourceRecord => {
    const model = deps.route(agentId)
    if (model === undefined) {
      throw new Error(`bot-core: session "${agentId}" has made no model request yet`)
    }
    return {
      sessionId: agentId,
      sessionKind,
      version: deps.version,
      dshVersion: deps.dshVersion,
      model: { provider: model.provider, model: model.model },
    }
  }

  const openOf = (botId: string) =>
    deps.store.reports().filter((report) => report.botId === botId && isOpenFeedback(report.status))

  const list = (botId: string) => {
    const open = [...openOf(botId)].sort(newestFirst)
    return open.length === 0
      ? "You have no open feedback."
      : ["Your open feedback (newest first):", ...open.map(listLine)].join("\n")
  }

  const report = async (botId: string, source: FeedbackSourceRecord, args: FeedbackReportArgs) => {
    if (openOf(botId).length >= FEEDBACK_LIMITS.openPerBot) {
      throw new FeedbackToolError(
        `you already have ${FEEDBACK_LIMITS.openPerBot} open reports; append to one of them, or wait until your owner closes some`,
      )
    }
    const sent = deps.store
      .reports()
      .filter((known) => known.botId === botId && known.origin.sessionId === source.sessionId)
    if (sent.length >= FEEDBACK_LIMITS.newPerSession) {
      throw new FeedbackToolError(
        `this session already sent ${FEEDBACK_LIMITS.newPerSession} new reports; append to an existing one if it fits`,
      )
    }
    const botName = deps.botName(botId)
    if (botName === undefined) throw new Error(`bot-core: bot "${botId}" does not exist`)
    const at = deps.now()
    const id = deps.newId()
    await deps.store.add({
      id,
      botId,
      botName,
      kind: args.kind,
      status: "new",
      title: args.title,
      tried: args.tried,
      happened: args.happened,
      ...(args.workaround === undefined ? {} : { workaround: args.workaround }),
      wanted: args.wanted,
      tools: [...args.tools],
      connectors: [...args.connectors],
      origin: source,
      createdAt: at,
      lastAt: at,
      occurrences: 1,
      recent: [],
    })
    return `Sent feedback ${id}. If the same thing happens again, use action=append with this id instead of a new report.`
  }

  const append = async (botId: string, source: FeedbackSourceRecord, args: FeedbackAppendArgs) => {
    const known = openOf(botId).find((report) => report.id === args.id)
    if (known === undefined) throw new FeedbackToolError(notOpenText(args.id))
    const added = known.recent.filter((entry) => entry.sessionId === source.sessionId).length
    if (added >= FEEDBACK_LIMITS.appendsPerSession) {
      throw new FeedbackToolError(
        `this session already added to "${args.id}" ${FEEDBACK_LIMITS.appendsPerSession} times; there is no need to add more`,
      )
    }
    try {
      const updated = await deps.store.addOccurrence(botId, args.id, {
        ...source,
        at: deps.now(),
        happened: args.happened,
        ...(args.workaround === undefined ? {} : { workaround: args.workaround }),
      })
      return `Added to ${args.id} (now ${times(updated.occurrences)}).`
    } catch (error) {
      if (error instanceof FeedbackStoreError && error.code === "not-open") {
        throw new FeedbackToolError(notOpenText(args.id))
      }
      throw error
    }
  }

  return {
    available(botId, token, agentId) {
      if (!feedbackActive(deps.store, botId)) return false
      try {
        return offersFeedback(true, sessionKindOf(botId, token, agentId))
      } catch {
        return false
      }
    },
    async call(botId, token, request) {
      const kind = sessionKindOf(botId, token, request.agentId)
      if (!feedbackActive(deps.store, botId) || !isWorkingSession(kind)) {
        throw new FeedbackToolError(NOT_AVAILABLE)
      }
      const args = parseFeedbackArgs(request.args, deps.connector)
      if (args.action === "list") return { text: list(botId) }
      return lines.run(botId, async () => {
        if (!feedbackActive(deps.store, botId)) throw new FeedbackToolError(NOT_AVAILABLE)
        const source = sourceOf(request.agentId, kind)
        const text =
          args.action === "report"
            ? await report(botId, source, args)
            : await append(botId, source, args)
        return { text }
      })
    },
  }
}
