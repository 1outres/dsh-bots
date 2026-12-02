import { z } from "zod"
import type { SessionToolName, SessionToolResponse } from "../../internal"
import type { BotManagedSession } from "../../shared/managed-sessions"
import type {
  OperatorCommandOutcome,
  OperatorGoalChange,
  OperatorGoalOutcome,
  OperatorQueueAction,
  OperatorRoute,
  OperatorTarget,
} from "../operator/contract"
import { dshRefusalOf } from "../operator/refusal"
import type { SessionOps } from "../operator/session-ops"
import { messageSeqIn } from "./deliverables"
import type { ManagedFollow } from "./follow"
import type { MainForks } from "./forks"
import { queueOf } from "./queue"
import type { SessionSources } from "./reading"
import type { ManagedSessions } from "./sessions"
import { MAX_TITLE_LENGTH, parse, SessionToolError } from "./tool-args"
import { transcriptTextOf } from "./transcript"

export const OPERATION_TOOL_NAMES = [
  "session_queue",
  "session_continue",
  "session_archive",
  "session_unarchive",
  "session_fork",
  "session_rename",
  "session_goal",
  "session_command",
] as const satisfies readonly SessionToolName[]

export type OperationToolName = (typeof OPERATION_TOOL_NAMES)[number]

export const SESSION_COMMANDS: readonly string[] = ["compact"]

export interface SessionOperationsDeps {
  managed(botId: string, mainSessionId: string, sessionId: string): BotManagedSession
  route(mainSessionId: string): OperatorRoute
  readonly sessions: Pick<ManagedSessions, "start" | "relabel" | "archiveByMain" | "unarchived">
  readonly operator: Pick<
    SessionOps,
    | "continueTurn"
    | "updateQueue"
    | "archive"
    | "unarchive"
    | "fork"
    | "rename"
    | "goal"
    | "command"
  >
  readonly sources: Pick<SessionSources, "messages" | "log" | "observe">
  readonly follow: Pick<ManagedFollow, "stopping" | "ownGoalChange">
  readonly forks: Pick<MainForks, "during">
  readonly commands: readonly string[]
  running(sessionId: string): boolean
}

export interface SessionOperations {
  run(
    tool: OperationToolName,
    botId: string,
    mainSessionId: string,
    args: unknown,
  ): Promise<SessionToolResponse>
}

const sessionId = z.string().min(1)
const text = z.string().trim().min(1)
const title = text.max(MAX_TITLE_LENGTH)
const ref = { goal_id: z.string().min(1), revision: z.number().int().positive() }
const maxRounds = z.number().int().positive()

const schemas = {
  session_queue: z.strictObject({
    session_id: sessionId,
    item_id: z.string().min(1),
    action: z.enum(["edit", "remove", "steer"]),
    message: text.optional(),
  }),
  session_continue: z.strictObject({ session_id: sessionId }),
  session_archive: z.strictObject({ session_id: sessionId }),
  session_unarchive: z.strictObject({ session_id: sessionId }),
  session_fork: z.strictObject({
    session_id: sessionId,
    at_message: z.string().min(1).optional(),
    title,
  }),
  session_rename: z.strictObject({ session_id: sessionId, title }),
  session_goal: z.discriminatedUnion("action", [
    z.strictObject({
      session_id: sessionId,
      action: z.literal("create"),
      objective: text,
      max_rounds: maxRounds.optional(),
    }),
    z
      .strictObject({
        session_id: sessionId,
        action: z.literal("edit"),
        ...ref,
        objective: text.optional(),
        max_rounds: maxRounds.optional(),
      })
      .refine((args) => args.objective !== undefined || args.max_rounds !== undefined, {
        path: ["objective"],
        message: "give objective or max_rounds, or both",
      }),
    z.strictObject({
      session_id: sessionId,
      action: z.enum(["pause", "resume", "complete", "clear"]),
      ...ref,
    }),
  ]),
  session_command: z.strictObject({ session_id: sessionId, line: text }),
} as const satisfies { readonly [Tool in OperationToolName]: z.ZodType }

type GoalArgs = z.infer<(typeof schemas)["session_goal"]>
type QueueArgs = z.infer<(typeof schemas)["session_queue"]>

function queueActionOf(args: QueueArgs): OperatorQueueAction {
  switch (args.action) {
    case "edit":
      if (args.message === undefined) throw new SessionToolError("message: needed with edit")
      return { kind: "edit", text: args.message }
    case "remove":
    case "steer":
      if (args.message !== undefined) throw new SessionToolError("message: goes only with edit")
      return { kind: args.action }
  }
}

const COMMAND_LINE = /^\/([a-z][a-z0-9_-]*)(?=$|[\t\n\r ])/u

const CONTINUE_REASONS: Readonly<Record<string, string>> = {
  NO_CONTINUABLE_FAILURE_OR_PENDING_INPUT:
    "it has no failed turn to continue, or a message already waits for it",
}

const DRIVING_GOAL_CHANGES: readonly OperatorGoalChange["kind"][] = ["create", "edit", "resume"]

const QUEUE_DONE: { readonly [Kind in OperatorQueueAction["kind"]]: string } = {
  edit: "Edited queued message",
  remove: "Removed queued message",
  steer: "Moved into the running turn queued message",
}

const SENDERS = { owner: "your owner", other: "someone else" } as const

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function goalChangeOf(args: GoalArgs): OperatorGoalChange {
  if (args.action === "create") {
    return {
      kind: "create",
      objective: args.objective,
      ...(args.max_rounds === undefined ? {} : { maxRounds: args.max_rounds }),
    }
  }
  const goalRef = { id: args.goal_id, revision: args.revision }
  if (args.action === "edit") {
    return {
      kind: "edit",
      ref: goalRef,
      ...(args.objective === undefined ? {} : { objective: args.objective }),
      ...(args.max_rounds === undefined ? {} : { maxRounds: args.max_rounds }),
    }
  }
  return { kind: args.action, ref: goalRef }
}

function goalOutcomeText(sessionId: string, outcome: OperatorGoalOutcome): string {
  switch (outcome.kind) {
    case "created":
      return `Set goal ${outcome.ref.id} (revision ${outcome.ref.revision}) in session ${sessionId}.`
    case "changed":
      return `Goal ${outcome.goal.id} (revision ${outcome.goal.revision}) of session ${sessionId} is now ${outcome.goal.phase}.`
    case "cleared":
      return `Cleared goal ${outcome.ref.id} of session ${sessionId}.`
  }
}

function commandText(name: string, outcome: Exclude<OperatorCommandOutcome, { kind: "unknown" }>) {
  if (outcome.kind === "error") return `/${name} failed: ${outcome.text}`
  return outcome.text === undefined ? `/${name} succeeded.` : `/${name} succeeded: ${outcome.text}`
}

export function usable(session: BotManagedSession): BotManagedSession {
  if (session.archived === true) {
    throw new SessionToolError(
      `session "${session.sessionId}" is archived; bring it back with session_unarchive first`,
    )
  }
  return session
}

export function createSessionOperations(deps: SessionOperationsDeps): SessionOperations {
  const targetOf = (session: BotManagedSession, mainSessionId: string): OperatorTarget => ({
    botId: session.botId,
    sessionId: session.sessionId,
    route: deps.route(mainSessionId),
  })

  const queue = async (target: OperatorTarget, botId: string, args: QueueArgs) => {
    const action = queueActionOf(args)
    const { inbox } = await deps.sources.observe(target.sessionId)
    if (inbox === undefined) throw new SessionToolError("this session has no queue in DSH")
    const item = queueOf(inbox, botId).find((queued) => queued.id === args.item_id)
    if (item === undefined) {
      throw new SessionToolError(
        `item_id: "${args.item_id}" is not waiting in the queue of this session (see session_read)`,
      )
    }
    if (item.sender !== "you") {
      throw new SessionToolError(
        `item_id: "${args.item_id}" was sent by ${SENDERS[item.sender]}; you change only the messages you sent`,
      )
    }
    await deps.operator.updateQueue({ ...target, itemId: item.id, action })
    return {
      text: `${QUEUE_DONE[action.kind]} ${item.id} of session ${target.sessionId}.`,
      data: { itemId: item.id, action: action.kind },
    }
  }

  const continueTurn = async (target: OperatorTarget) => {
    try {
      await deps.operator.continueTurn(target)
    } catch (error) {
      const refusal = dshRefusalOf(error)
      if (refusal?.code !== "session/agent-busy") throw error
      const known = refusal.reason === undefined ? undefined : CONTINUE_REASONS[refusal.reason]
      throw new SessionToolError(
        `DSH did not continue session ${target.sessionId}: ${known ?? refusal.message}`,
      )
    }
    return {
      text: `Continued session ${target.sessionId}; its turn is running. When it ends, a [session] notice reaches you.`,
      data: { continued: target.sessionId },
    }
  }

  const archive = async (session: BotManagedSession, target: OperatorTarget) => {
    if (session.archived === true) {
      throw new SessionToolError(`session "${session.sessionId}" is already archived`)
    }
    if (deps.running(session.sessionId)) deps.follow.stopping(session.sessionId)
    await deps.sessions.archiveByMain(session.botId, session.sessionId, () =>
      deps.operator.archive(target),
    )
    return {
      text: `Archived session ${session.sessionId}; what it ran is stopped. You still manage it: read or fork it, or bring it back with session_unarchive.`,
      data: { archived: session.sessionId },
    }
  }

  const unarchive = async (session: BotManagedSession, target: OperatorTarget) => {
    if (session.archived !== true) {
      throw new SessionToolError(`session "${session.sessionId}" is not one you archived`)
    }
    await deps.operator.unarchive(target)
    await deps.sessions.unarchived(session.sessionId)
    return {
      text: `Unarchived session ${session.sessionId}.`,
      data: { unarchived: session.sessionId },
    }
  }

  const forkPoint = async (sessionIdOfSource: string, messageId: string | undefined) => {
    if (messageId === undefined) return {}
    const shown = transcriptTextOf(await deps.sources.messages(sessionIdOfSource), messageId)
    const seq =
      shown === undefined
        ? undefined
        : messageSeqIn((await deps.sources.log(sessionIdOfSource)).events, messageId)
    if (seq === undefined) {
      throw new SessionToolError(
        `at_message: "${messageId}" is not a message session_read shows in this session`,
      )
    }
    return { atSeq: seq }
  }

  const fork = async (
    session: BotManagedSession,
    target: OperatorTarget,
    args: z.infer<(typeof schemas)["session_fork"]>,
  ) => {
    const at = await forkPoint(session.sessionId, args.at_message)
    const child = await deps.forks.during(session.botId, () =>
      deps.operator.fork({ ...target, ...at }),
    )
    let forked: BotManagedSession
    try {
      forked = await deps.sessions.start(session.botId, child, {
        target: session.target,
        answerer: session.answerer,
        label: args.title,
      })
    } catch (error) {
      throw new SessionToolError(
        `DSH forked session ${session.sessionId} into session ${child}, but you cannot manage it: ${messageOf(error)}`,
      )
    }
    try {
      await deps.operator.rename({ ...target, sessionId: child, title: args.title })
    } catch (error) {
      throw new SessionToolError(
        `Forked session ${session.sessionId} into session ${child}, which you now manage, but could not title it: ${messageOf(error)}`,
      )
    }
    return {
      text: `Forked session ${session.sessionId} into session ${child} "${args.title}"; you manage it, and it waits for your message (session_send).`,
      data: { session: forked },
    }
  }

  const rename = async (session: BotManagedSession, target: OperatorTarget, label: string) => {
    await deps.operator.rename({ ...target, title: label })
    const renamed = await deps.sessions.relabel(session.botId, session.sessionId, label)
    return {
      text: `Renamed session ${session.sessionId} to "${label}".`,
      data: { session: renamed },
    }
  }

  const goal = async (target: OperatorTarget, args: GoalArgs) => {
    const change = goalChangeOf(args)
    if (target.route.via === "peer" && DRIVING_GOAL_CHANGES.includes(change.kind)) {
      throw new SessionToolError(
        "a goal keeps the session working on its own, so you set one only for your owner, not for a peer's request",
      )
    }
    const outcome = await deps.follow.ownGoalChange(target.sessionId, () =>
      deps.operator.goal({ ...target, change }),
    )
    return { text: goalOutcomeText(target.sessionId, outcome), data: { goal: outcome } }
  }

  const command = async (target: OperatorTarget, line: string) => {
    const name = COMMAND_LINE.exec(line)?.[1]
    const allowed = deps.commands.map((each) => `/${each}`).join(", ")
    if (name === undefined) {
      throw new SessionToolError(`line: write a command line, such as ${allowed}`)
    }
    if (!deps.commands.includes(name)) {
      throw new SessionToolError(
        `line: /${name} is not a command you may run; you may run ${allowed}`,
      )
    }
    const outcome = await deps.operator.command({ ...target, line })
    if (outcome.kind === "unknown") {
      throw new SessionToolError(`line: /${name} is not a command of this session`)
    }
    return { text: commandText(name, outcome), data: { command: name, result: outcome } }
  }

  return {
    async run(tool, botId, mainSessionId, args) {
      const find = (id: string) => deps.managed(botId, mainSessionId, id)
      switch (tool) {
        case "session_queue": {
          const input = parse(schemas.session_queue, args)
          const session = usable(find(input.session_id))
          return queue(targetOf(session, mainSessionId), botId, input)
        }
        case "session_continue": {
          const input = parse(schemas.session_continue, args)
          return continueTurn(targetOf(usable(find(input.session_id)), mainSessionId))
        }
        case "session_archive": {
          const session = find(parse(schemas.session_archive, args).session_id)
          return archive(session, targetOf(session, mainSessionId))
        }
        case "session_unarchive": {
          const session = find(parse(schemas.session_unarchive, args).session_id)
          return unarchive(session, targetOf(session, mainSessionId))
        }
        case "session_fork": {
          const input = parse(schemas.session_fork, args)
          const session = find(input.session_id)
          return fork(session, targetOf(session, mainSessionId), input)
        }
        case "session_rename": {
          const input = parse(schemas.session_rename, args)
          const session = find(input.session_id)
          return rename(session, targetOf(session, mainSessionId), input.title)
        }
        case "session_goal": {
          const input = parse(schemas.session_goal, args)
          return goal(targetOf(usable(find(input.session_id)), mainSessionId), input)
        }
        case "session_command": {
          const input = parse(schemas.session_command, args)
          return command(targetOf(usable(find(input.session_id)), mainSessionId), input.line)
        }
      }
    },
  }
}
