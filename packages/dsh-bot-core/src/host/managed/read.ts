import { z } from "zod"
import type { BotInteraction } from "../../shared/interactions"
import type { TextPage } from "../paging/pages"
import { pageRange, pageText } from "../paging/texts"
import type { SessionHead } from "./head"
import type { SessionSubagent } from "./subagents"
import {
  planReadOn,
  type ReadPlace,
  renderEntry,
  type Transcript,
  type TranscriptEntry,
} from "./transcript"
import type { DshWait } from "./waits"

export const DEFAULT_READ_LIMIT = 10
export const MAX_READ_LIMIT = 50
export const DEFAULT_READ_TOOLS = 5
export const MAX_READ_TOOLS = 50

export type SessionState = "idle" | "running" | "waiting"

export type SessionReadRequest =
  | {
      readonly kind: "messages"
      readonly sessionId: string
      readonly subagent?: string
      readonly after?: string
      readonly limit: number
      readonly tools: number
    }
  | {
      readonly kind: "message"
      readonly sessionId: string
      readonly subagent?: string
      readonly messageId: string
      readonly offset: number
    }
  | {
      readonly kind: "plan"
      readonly sessionId: string
      readonly interactionId: string
      readonly offset: number
    }

export type SessionReadData =
  | ({
      readonly kind: "messages"
      readonly sessionId: string
      readonly subagent?: SessionSubagent
      readonly state: SessionState
      readonly waiting: readonly BotInteraction[]
      readonly waitingForOwner: readonly DshWait[]
      readonly head: SessionHead
    } & Transcript)
  | {
      readonly kind: "message"
      readonly sessionId: string
      readonly subagent?: SessionSubagent
      readonly message: TranscriptEntry
    }
  | {
      readonly kind: "plan"
      readonly sessionId: string
      readonly interactionId: string
      readonly page: TextPage
    }

const readArgs = z.strictObject({
  session_id: z.string().min(1),
  subagent: z.string().min(1).optional(),
  after: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(MAX_READ_LIMIT).optional(),
  tools: z.number().int().min(0).max(MAX_READ_TOOLS).optional(),
  message_id: z.string().min(1).optional(),
  interaction_id: z.string().min(1).optional(),
  offset: z.number().int().min(0).optional(),
})

type ReadArgs = z.infer<typeof readArgs>

interface ArgProblem {
  readonly path: keyof ReadArgs
  readonly message: string
}

const PAGE_ARGS = ["message_id", "interaction_id"] as const
const LIST_ARGS = ["after", "limit", "tools"] as const

function argProblems(args: ReadArgs): readonly ArgProblem[] {
  const given = PAGE_ARGS.filter((name) => args[name] !== undefined)
  const [target] = given
  const subagentProblem: readonly ArgProblem[] =
    args.subagent !== undefined && args.interaction_id !== undefined
      ? [{ path: "subagent", message: "does not go with interaction_id" }]
      : []
  if (target === undefined) {
    return args.offset === undefined
      ? []
      : [{ path: "offset", message: "goes only with message_id or interaction_id" }]
  }
  return [
    ...subagentProblem,
    ...(given.length > 1
      ? [
          {
            path: "interaction_id" as const,
            message: "give message_id or interaction_id, not both",
          },
        ]
      : []),
    ...LIST_ARGS.flatMap((name) =>
      args[name] === undefined ? [] : [{ path: name, message: `does not go with ${target}` }],
    ),
    ...(args.offset === undefined
      ? [{ path: "offset" as const, message: `needed with ${target} (0 reads from the start)` }]
      : []),
  ]
}

function checkArgs(args: ReadArgs, ctx: z.RefinementCtx<ReadArgs>) {
  for (const problem of argProblems(args)) {
    ctx.addIssue({ code: "custom", path: [problem.path], message: problem.message })
  }
}

function requestOf(args: ReadArgs): SessionReadRequest {
  const sessionId = args.session_id
  const subagent = args.subagent === undefined ? {} : { subagent: args.subagent }
  if (args.message_id !== undefined && args.offset !== undefined) {
    return {
      kind: "message",
      sessionId,
      ...subagent,
      messageId: args.message_id,
      offset: args.offset,
    }
  }
  if (args.interaction_id !== undefined && args.offset !== undefined) {
    return { kind: "plan", sessionId, interactionId: args.interaction_id, offset: args.offset }
  }
  return {
    kind: "messages",
    sessionId,
    ...subagent,
    ...(args.after === undefined ? {} : { after: args.after }),
    limit: args.limit ?? DEFAULT_READ_LIMIT,
    tools: args.tools ?? DEFAULT_READ_TOOLS,
  }
}

export const sessionReadSchema = readArgs.superRefine(checkArgs).transform(requestOf)

const placeText = (place: ReadPlace) =>
  place.subagent === undefined
    ? `Session ${place.sessionId}`
    : `Subagent ${place.subagent} of session ${place.sessionId}`

export function renderMessagePage(place: ReadPlace, entry: TranscriptEntry): string {
  return [
    `${placeText(place)}: one message, ${pageRange(entry.page)}.`,
    renderEntry(place, entry),
  ].join("\n")
}

export function renderPlanPage(sessionId: string, interactionId: string, page: TextPage): string {
  return [
    `Session ${sessionId}: plan of interaction ${interactionId}, ${pageRange(page)}.`,
    pageText(page, planReadOn(sessionId, interactionId)),
  ].join("\n")
}
