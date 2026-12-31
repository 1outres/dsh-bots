import { z } from "zod"
import type { BotSessionModelRequest } from "../../contract"
import {
  type BotToolOffer,
  SESSION_TOOL_NAMES,
  type SessionToolName,
  type SessionToolRequest,
  type SessionToolResponse,
} from "../../internal"
import { formatBytes } from "../../shared/bytes"
import type {
  BotAnswerResult,
  BotInteraction,
  BotInteractionAnswer,
  BotPlanReviewInteraction,
} from "../../shared/interactions"
import {
  type BotManagedSession,
  type BotManagedTarget,
  DEFAULT_ANSWERER,
} from "../../shared/managed-sessions"
import type { BotModelChoice } from "../../shared/models"
import type { BotWorkspaceGrant, DshWorkspace } from "../../shared/workspaces"
import type { HostTrafficRefusal } from "../exits/policy"
import { delegateNamed, missingDelegateMessage, modelIdOf } from "../models/delegates"
import type { OperatorAttachment, OperatorImage, OperatorRoute } from "../operator/contract"
import type { FetchedFile, FetchRequest } from "../operator/fetch"
import type { SessionOps } from "../operator/session-ops"
import { PAGE_CHARS, pageAt, type TextPage } from "../paging/pages"
import { pastEnd } from "../paging/texts"
import type { WorkspaceGate } from "./approval"
import { type ManagedCall, openManagedCall } from "./call"
import { delegationIn } from "./delegation"
import { fetchSourceIn } from "./deliverables"
import {
  type FastMode,
  type FastModeChange,
  type FastModePlan,
  fastModeListingText,
  fastModeRefusalText,
} from "./fast-mode"
import type { ManagedFollow } from "./follow"
import type { MainForks } from "./forks"
import { headText, type SessionHead } from "./head"
import type { ObservedPressure } from "./observed"
import { createSessionOperations, OPERATION_TOOL_NAMES, type OperationToolName } from "./operations"
import {
  renderMessagePage,
  renderPlanPage,
  type SessionReadData,
  type SessionReadRequest,
  type SessionState,
  sessionReadSchema,
} from "./read"
import type { SessionSources } from "./reading"
import type { ManagedSessions } from "./sessions"
import { contextUseOf } from "./stats"
import { type SessionSubagent, subagentAt, subagentsUnder } from "./subagents"
import { MAX_TITLE_LENGTH, parse, SessionToolError } from "./tool-args"
import {
  describeInteraction,
  type ReadPlace,
  renderTranscript,
  SESSION_VOICES,
  subagentVoices,
  type TranscriptEntry,
  type TranscriptVoices,
  transcriptOf,
  transcriptTextOf,
} from "./transcript"
import type { DshWait } from "./waits"

export type SessionActivity = Exclude<SessionState, "waiting">

export const SESSION_TOOL_SESSIONS = ["main"] as const

export const SESSION_TOOL_OFFERS: readonly BotToolOffer[] = SESSION_TOOL_NAMES.map((name) => ({
  family: "session",
  name,
  sessions: SESSION_TOOL_SESSIONS,
}))

export interface ManagedToolsDeps {
  refusal(botId: string, token: string, agentId: string): string | undefined
  sessions: ManagedSessions
  models(botId: string): {
    readonly main: BotModelChoice
    readonly delegates: readonly BotModelChoice[]
  }
  create(botId: string, title: string, model: BotSessionModelRequest): Promise<string>
  createInWorkspace(
    grant: BotWorkspaceGrant,
    options: { readonly title: string; readonly model: BotModelChoice },
  ): Promise<string>
  workspaces(
    botId: string,
  ): readonly { readonly grant: BotWorkspaceGrant; readonly workspace: DshWorkspace }[]
  readonly workspace: WorkspaceGate
  readonly hostTrafficRefusal: HostTrafficRefusal
  route(mainSessionId: string): OperatorRoute
  attachments(botId: string, paths: readonly string[]): Promise<readonly OperatorAttachment[]>
  operator: SessionOps
  forks: Pick<MainForks, "during">
  commands: readonly string[]
  sources: SessionSources
  fastMode: FastMode
  fetch(request: FetchRequest): Promise<FetchedFile>
  now(): number
  activity(sessionId: string): SessionActivity
  interactions(sessionId: string): readonly BotInteraction[]
  waits(sessionId: string): readonly DshWait[]
  answer(
    sessionId: string,
    interactionId: string,
    answer: BotInteractionAnswer,
  ): Promise<BotAnswerResult>
  stop(sessionId: string): void
  follow: Pick<ManagedFollow, "stopping" | "ownGoalChange">
}

export interface ManagedTools {
  available(botId: string, token: string, agentId: string): boolean
  call(
    botId: string,
    token: string,
    request: SessionToolRequest,
    signal: AbortSignal,
  ): Promise<SessionToolResponse>
}

const sessionId = z.string().min(1)
const text = z.string().trim().min(1)

const WORKSPACE_TARGET = /^workspace:(.+)$/

const attachments = z.array(z.strictObject({ path: z.string().trim().min(1) })).optional()

const pathsOf = (list: z.infer<typeof attachments>): readonly string[] =>
  (list ?? []).map((entry) => entry.path)

const target = z.union([z.literal("bot"), z.string().regex(WORKSPACE_TARGET)], {
  message: 'target must be "bot" or "workspace:<id>" (see session_list)',
})

const schemas = {
  session_start: z.strictObject({
    target,
    title: text.max(MAX_TITLE_LENGTH),
    instruction: text,
    model: z.string().min(1).optional(),
    answerer: z.enum(["main", "owner"]).optional(),
    fast_mode: z.boolean().optional(),
    attachments,
  }),
  session_fast_mode: z.strictObject({
    session_id: sessionId,
    enabled: z.boolean(),
  }),
  session_send: z.strictObject({
    session_id: sessionId,
    subagent: z.string().min(1).optional(),
    message: text,
    mode: z.enum(["queue", "steer"]).optional(),
    attachments,
  }),
  session_read: sessionReadSchema,
  session_answer: z.strictObject({
    session_id: sessionId,
    interaction_id: z.string().min(1),
    answers: z
      .array(
        z.strictObject({
          id: z.string().min(1),
          selected: z.array(z.string()),
          custom: z.string().optional(),
        }),
      )
      .optional(),
    approved: z.boolean().optional(),
    feedback: z.string().optional(),
  }),
  session_stop: z.strictObject({ session_id: sessionId, subagent: z.string().min(1).optional() }),
  session_fetch: z.strictObject({
    session_id: sessionId,
    subagent: z.string().min(1).optional(),
    attachment_id: z.string().min(1),
  }),
  session_list: z.strictObject({}),
  session_release: z.strictObject({ session_id: sessionId }),
} as const satisfies {
  readonly [Tool in Exclude<SessionToolName, OperationToolName>]: z.ZodType
}

const isOperation = (tool: SessionToolName): tool is OperationToolName =>
  (OPERATION_TOOL_NAMES as readonly string[]).includes(tool)

function targetOf(value: string): BotManagedTarget {
  const workspace = WORKSPACE_TARGET.exec(value)
  return workspace === null
    ? { kind: "bot" }
    : { kind: "workspace", workspaceId: workspace[1] as string }
}

type SessionCreation =
  | { readonly kind: "bot"; readonly model: BotSessionModelRequest }
  | {
      readonly kind: "workspace"
      readonly grant: BotWorkspaceGrant
      readonly model: BotModelChoice
    }

const ORIGIN_TEXT = { main: "started by you", owner: "handed over by your owner" } as const
const ANSWERER_TEXT = { main: "you", owner: "your owner" } as const

function answerOf(
  interaction: BotInteraction,
  args: z.infer<(typeof schemas)["session_answer"]>,
): BotInteractionAnswer {
  switch (interaction.kind) {
    case "question":
      if (args.answers === undefined) {
        throw new SessionToolError("answers: give one answer per question of this interaction")
      }
      return {
        kind: "question",
        answers: args.answers.map((item) => ({
          id: item.id,
          selected: item.selected,
          ...(item.custom === undefined ? {} : { custom: item.custom }),
        })),
      }
    case "plan-review":
      if (args.approved === undefined) {
        throw new SessionToolError("approved: approve (true) or reject (false) the plan")
      }
      return {
        kind: "plan-review",
        approved: args.approved,
        ...(args.feedback === undefined ? {} : { feedback: args.feedback }),
      }
    case "approval":
      throw new SessionToolError("approvals are answered by your owner in the Web UI")
  }
}

function paged(text: string, offset: number): TextPage {
  const outcome = pageAt(text, offset, PAGE_CHARS)
  if (outcome.kind === "past-end") {
    throw new SessionToolError(pastEnd(outcome.offset, outcome.total))
  }
  return outcome.page
}

const PERMISSION_TEXT = (grant: BotWorkspaceGrant) =>
  `sandbox ${grant.permission.sandbox}, approval ${grant.permission.approval}`

interface SessionReadResponse {
  readonly text: string
  readonly data: SessionReadData
}

type ListedState = SessionState | "archived"

type ListedContext =
  | { readonly kind: "known"; readonly percent: number }
  | { readonly kind: "unknown" }
  | { readonly kind: "unreadable"; readonly reason: string }

interface ReadTarget {
  readonly session: BotManagedSession
  readonly subagent?: SessionSubagent
  readonly subagents?: readonly SessionSubagent[]
}

const sessionIdOf = (target: ReadTarget) =>
  target.subagent === undefined ? target.session.sessionId : target.subagent.sessionId

const subagentName = (subagent: SessionSubagent) => subagent.path ?? subagent.sessionId

const placeOf = (target: ReadTarget): ReadPlace =>
  target.subagent === undefined
    ? { sessionId: target.session.sessionId }
    : { sessionId: target.session.sessionId, subagent: subagentName(target.subagent) }

export function createManagedTools(deps: ManagedToolsDeps): ManagedTools {
  const stateOf = (session: BotManagedSession): SessionState =>
    deps.interactions(session.sessionId).some((interaction) => interaction.kind !== "approval") ||
    deps.waits(session.sessionId).length > 0
      ? "waiting"
      : deps.activity(session.sessionId)

  const placeText = (session: BotManagedSession) =>
    session.target.kind === "workspace" ? ` (Workspace ${session.target.workspaceId})` : ""

  const contextText = (context: ListedContext) => {
    switch (context.kind) {
      case "known":
        return `; context ${Math.round(context.percent)}%`
      case "unknown":
        return ""
      case "unreadable":
        return `; context could not be read: ${context.reason}`
    }
  }

  const listedStateOf = (session: BotManagedSession): ListedState =>
    session.archived === true ? "archived" : stateOf(session)

  const describe = (session: BotManagedSession, context: ListedContext) =>
    `- ${session.sessionId}${session.label === undefined ? "" : ` "${session.label}"`}${placeText(session)}: ${ORIGIN_TEXT[session.origin]}; questions answered by ${ANSWERER_TEXT[session.answerer]}; ${listedStateOf(session)}${contextText(context)}`

  const describeWorkspace = ({
    grant,
    workspace,
  }: {
    readonly grant: BotWorkspaceGrant
    readonly workspace: DshWorkspace
  }) =>
    `- workspace:${workspace.workspaceId} "${workspace.title}" at ${workspace.path}: Agent preset ${grant.agentPreset}, ${PERMISSION_TEXT(grant)}, model ${modelIdOf(grant.model)}`

  const delegate = (botId: string, id: string): BotModelChoice => {
    const { delegates } = deps.models(botId)
    const choice = delegateNamed(delegates, id)
    if (choice !== undefined) return choice
    throw new SessionToolError(missingDelegateMessage(delegates, id))
  }

  const creationOf = (
    botId: string,
    target: BotManagedTarget,
    model: string | undefined,
  ): SessionCreation => {
    if (target.kind === "bot") {
      return {
        kind: "bot",
        model:
          model === undefined
            ? { role: "main" }
            : { role: "delegate", choice: delegate(botId, model) },
      }
    }
    const granted = deps
      .workspaces(botId)
      .find(({ workspace }) => workspace.workspaceId === target.workspaceId)
    if (granted === undefined) {
      throw new SessionToolError(
        `target: Workspace "${target.workspaceId}" is not one granted to you (see session_list)`,
      )
    }
    return {
      kind: "workspace",
      grant: granted.grant,
      model: model === undefined ? granted.grant.model : delegate(botId, model),
    }
  }

  const create = (botId: string, creation: SessionCreation, title: string): Promise<string> =>
    creation.kind === "bot"
      ? deps.create(botId, title, creation.model)
      : deps.createInWorkspace(creation.grant, { title, model: creation.model })

  const creationChoice = (botId: string, creation: SessionCreation): BotModelChoice => {
    if (creation.kind === "workspace") return creation.model
    return creation.model.role === "main" ? deps.models(botId).main : creation.model.choice
  }

  const waitingIn = (session: BotManagedSession, interactionId: string): BotInteraction => {
    if (session.answerer !== "main") {
      throw new SessionToolError("your owner answers the questions of this session in the Web UI")
    }
    const interaction = deps
      .interactions(session.sessionId)
      .find((open) => open.id === interactionId)
    if (interaction === undefined) {
      throw new SessionToolError(
        `interaction "${interactionId}" is not waiting in this session (see session_read)`,
      )
    }
    return interaction
  }

  const send = (
    mainSessionId: string,
    session: BotManagedSession,
    message: {
      readonly text: string
      readonly attachments: readonly OperatorAttachment[]
      readonly mode: "queue" | "steer"
    },
  ) =>
    deps.operator.prompt({
      botId: session.botId,
      sessionId: session.sessionId,
      route: deps.route(mainSessionId),
      ...message,
    })

  const subagentsOfSession = async (session: BotManagedSession) =>
    deps.sources.subagents(session.sessionId, await deps.sources.observe(session.sessionId))

  const subagentOf = async (
    session: BotManagedSession,
    address: string,
  ): Promise<{ readonly subagent: SessionSubagent; readonly rows: readonly SessionSubagent[] }> => {
    const rows = await subagentsOfSession(session)
    if (rows === undefined) {
      throw new SessionToolError("subagent: this session has no subagent catalog in DSH")
    }
    const subagent = subagentAt(rows, address)
    if (subagent === undefined) {
      throw new SessionToolError(
        `subagent: "${address}" is not a subagent of this session (see session_read)`,
      )
    }
    if (subagent.mode === "external" || subagent.unreadable !== undefined) {
      throw new SessionToolError(`subagent: "${address}" has no session bot-core can reach`)
    }
    return { subagent, rows }
  }

  const readTarget = async (
    session: BotManagedSession,
    address: string | undefined,
  ): Promise<ReadTarget> => {
    if (address === undefined) return { session }
    const { subagent, rows } = await subagentOf(session, address)
    return { session, subagent, subagents: subagentsUnder(rows, subagent) }
  }

  const headOf = async (target: ReadTarget): Promise<SessionHead> => {
    const sessionId = sessionIdOf(target)
    const observed = await deps.sources.observe(sessionId)
    const subagents =
      target.subagent === undefined
        ? await deps.sources.subagents(sessionId, observed)
        : target.subagents
    const head = await deps.sources.head(target.session.botId, sessionId, observed, subagents)
    if (target.subagent !== undefined) return head
    const fastMode = deps.fastMode.state(sessionId, deps.fastMode.sessionModel(observed))
    return fastMode === undefined ? head : { ...head, fastMode }
  }

  const firstLineOf = (target: ReadTarget, state: SessionState) => {
    const { session, subagent } = target
    if (subagent === undefined) {
      return `Session ${session.sessionId}${placeText(session)}: ${state}; questions answered by ${ANSWERER_TEXT[session.answerer]}.`
    }
    return `Subagent ${subagentName(subagent)} (${subagent.mode}, session ${subagent.sessionId}) of session ${session.sessionId}${placeText(session)}: ${state}.`
  }

  const voicesOf = async (target: ReadTarget): Promise<TranscriptVoices> =>
    target.subagent === undefined
      ? SESSION_VOICES
      : subagentVoices(delegationIn(await deps.sources.log(target.subagent.sessionId)))

  const readMessages = async (
    target: ReadTarget,
    request: Extract<SessionReadRequest, { kind: "messages" }>,
  ): Promise<SessionReadResponse> => {
    const sessionId = sessionIdOf(target)
    const [messages, head, voices] = await Promise.all([
      deps.sources.messages(sessionId),
      headOf(target),
      voicesOf(target),
    ])
    const transcript = transcriptOf(
      messages,
      {
        ...(request.after === undefined ? {} : { after: request.after }),
        limit: request.limit,
        tools: request.tools,
      },
      voices,
    )
    const root = target.subagent === undefined
    const waiting = root ? deps.interactions(sessionId) : []
    const inDsh = root ? deps.waits(sessionId) : []
    const state = root ? stateOf(target.session) : deps.activity(sessionId)
    const headLines = headText(head, deps.now())
    const lines = [
      firstLineOf(target, state),
      ...(headLines === "" ? [] : [headLines]),
      ...(waiting.length === 0
        ? []
        : [
            "Waiting for an answer:",
            ...waiting.map((interaction) => describeInteraction(sessionId, interaction)),
          ]),
      ...(inDsh.length === 0
        ? []
        : [
            "Waiting for your owner in the Web UI:",
            ...inDsh.map((wait) => `- ${wait.kind}: ${wait.summary}`),
          ]),
      renderTranscript(placeOf(target), transcript),
      ...(transcript.cursor === undefined ? [] : [`cursor: ${transcript.cursor}`]),
    ]
    return {
      text: lines.join("\n"),
      data: {
        kind: "messages",
        sessionId,
        ...(target.subagent === undefined ? {} : { subagent: target.subagent }),
        state,
        waiting,
        waitingForOwner: inDsh,
        head,
        ...transcript,
      },
    }
  }

  const readMessage = async (
    target: ReadTarget,
    request: Extract<SessionReadRequest, { kind: "message" }>,
  ): Promise<SessionReadResponse> => {
    const sessionId = sessionIdOf(target)
    const [messages, voices] = await Promise.all([
      deps.sources.messages(sessionId),
      voicesOf(target),
    ])
    const found = transcriptTextOf(messages, request.messageId, voices)
    if (found === undefined) {
      throw new SessionToolError(
        `message_id: "${request.messageId}" is not a message session_read shows in this session`,
      )
    }
    const { text, ...parts } = found
    const message: TranscriptEntry = { ...parts, page: paged(text, request.offset) }
    return {
      text: renderMessagePage(placeOf(target), message),
      data: {
        kind: "message",
        sessionId,
        ...(target.subagent === undefined ? {} : { subagent: target.subagent }),
        message,
      },
    }
  }

  const readPlan = (
    session: BotManagedSession,
    request: Extract<SessionReadRequest, { kind: "plan" }>,
  ): SessionReadResponse => {
    const review = deps
      .interactions(session.sessionId)
      .find(
        (open): open is BotPlanReviewInteraction =>
          open.id === request.interactionId && open.kind === "plan-review",
      )
    if (review === undefined) {
      throw new SessionToolError(
        `interaction_id: "${request.interactionId}" is not a plan review waiting in this session (see session_read)`,
      )
    }
    const page = paged(review.plan, request.offset)
    return {
      text: renderPlanPage(session.sessionId, review.id, page),
      data: { kind: "plan", sessionId: session.sessionId, interactionId: review.id, page },
    }
  }

  const read = async (
    call: ManagedCall,
    request: SessionReadRequest,
  ): Promise<SessionReadResponse> => {
    const session = await call.session(request.sessionId, {
      kind: "read",
      ...(request.kind === "plan" || request.subagent === undefined
        ? {}
        : { subagent: request.subagent }),
    })
    switch (request.kind) {
      case "messages":
        return readMessages(await readTarget(session, request.subagent), request)
      case "message":
        return readMessage(await readTarget(session, request.subagent), request)
      case "plan":
        return readPlan(session, request)
    }
  }

  const imagesOf = (files: readonly OperatorAttachment[]): readonly OperatorImage[] =>
    files.map((file) => {
      if (file.kind !== "image") {
        throw new SessionToolError(
          `attachments: a subagent takes only images, and "${file.name}" is not one`,
        )
      }
      return file
    })

  const sendToSubagent = async (
    mainSessionId: string,
    session: BotManagedSession,
    address: string,
    input: z.infer<(typeof schemas)["session_send"]>,
  ): Promise<SessionToolResponse> => {
    const { subagent } = await subagentOf(session, address)
    if (subagent.mode !== "continuable") {
      throw new SessionToolError(
        `subagent: "${address}" is a ${subagent.mode} subagent; only a continuable one takes messages`,
      )
    }
    await deps.operator.promptSubagent({
      botId: session.botId,
      sessionId: subagent.sessionId,
      route: deps.route(mainSessionId),
      text: input.message,
      images: imagesOf(await deps.attachments(session.botId, pathsOf(input.attachments))),
      mode: input.mode ?? "queue",
    })
    return {
      text: `Sent to subagent ${subagentName(subagent)} of session ${session.sessionId}.`,
      data: { sent: subagent.sessionId },
    }
  }

  const stopSubagent = async (
    mainSessionId: string,
    session: BotManagedSession,
    address: string,
  ): Promise<SessionToolResponse> => {
    const { subagent } = await subagentOf(session, address)
    if (deps.activity(subagent.sessionId) !== "running") {
      return { text: "It runs no turn.", data: { stopped: false } }
    }
    await deps.operator.interruptSubagent({
      botId: session.botId,
      sessionId: subagent.sessionId,
      route: deps.route(mainSessionId),
    })
    return { text: "Stopped its turn.", data: { stopped: true } }
  }

  const fetchFile = async (
    session: BotManagedSession,
    input: z.infer<(typeof schemas)["session_fetch"]>,
  ): Promise<SessionToolResponse> => {
    const target = await readTarget(session, input.subagent)
    const log = await deps.sources.log(sessionIdOf(target))
    const source = fetchSourceIn(log.events, input.attachment_id)
    if (source === undefined) {
      throw new SessionToolError(
        `attachment_id: "${input.attachment_id}" is not an attachment or a presented file of this session (see session_read)`,
      )
    }
    const fetched = await deps.fetch({
      botId: session.botId,
      sessionId: session.sessionId,
      place:
        session.target.kind === "bot" ? { kind: "bot", botId: session.botId } : { kind: "host" },
      source,
    })
    return {
      text: `Saved "${fetched.name}" (${formatBytes(fetched.bytes)}, sha256 ${fetched.sha256}) at ${fetched.path}.`,
      data: { fetched },
    }
  }

  const contextOf = async (session: BotManagedSession): Promise<ListedContext> => {
    let pressure: ObservedPressure | undefined
    try {
      pressure = await deps.sources.pressure(session.sessionId)
    } catch (error) {
      return { kind: "unreadable", reason: error instanceof Error ? error.message : String(error) }
    }
    const percent = pressure === undefined ? undefined : contextUseOf(pressure)?.percent
    return percent === undefined ? { kind: "unknown" } : { kind: "known", percent }
  }

  const contextData = (context: ListedContext) => {
    switch (context.kind) {
      case "known":
        return { contextPercent: context.percent }
      case "unknown":
        return {}
      case "unreadable":
        return { contextUnreadable: context.reason }
    }
  }

  const operations = createSessionOperations({
    route: (mainSessionId) => deps.route(mainSessionId),
    sessions: deps.sessions,
    operator: deps.operator,
    sources: deps.sources,
    fastMode: deps.fastMode,
    follow: deps.follow,
    forks: deps.forks,
    commands: deps.commands,
    running: (sessionId) => deps.activity(sessionId) === "running",
  })

  const run = async (
    call: ManagedCall,
    tool: SessionToolName,
    args: unknown,
  ): Promise<SessionToolResponse> => {
    if (isOperation(tool)) return operations.run(tool, call, args)
    const { botId, mainSessionId } = call
    switch (tool) {
      case "session_start": {
        const input = parse(schemas.session_start, args)
        const target = targetOf(input.target)
        const creation = creationOf(botId, target, input.model)
        const files = await deps.attachments(botId, pathsOf(input.attachments))
        const fastModel =
          input.fast_mode === true
            ? deps.fastMode.choiceModel(creationChoice(botId, creation))
            : undefined
        let fastPlan: Extract<FastModePlan, { readonly kind: "ready" }> | undefined
        if (fastModel !== undefined) {
          const plan = await deps.fastMode.plan(botId, fastModel)
          if (plan.kind === "refused") {
            throw new SessionToolError(`fast_mode: ${fastModeRefusalText(plan.reason)}`)
          }
          fastPlan = plan
        }
        await call.start(target, {
          kind: "start",
          title: input.title,
          instruction: input.instruction,
          ...(input.fast_mode === true ? { fastMode: true as const } : {}),
        })
        if (fastPlan !== undefined) {
          const confirmed = deps.fastMode.confirm(botId, fastPlan)
          if (confirmed.kind === "refused") {
            throw new SessionToolError(`fast_mode: ${fastModeRefusalText(confirmed.reason)}`)
          }
          fastPlan = confirmed
        }
        const created = await create(botId, creation, input.title)
        const session = await deps.sessions.start(botId, created, {
          target,
          answerer: input.answerer ?? DEFAULT_ANSWERER[target.kind],
          label: input.title,
        })
        if (fastPlan !== undefined) {
          let result: FastModeChange
          try {
            result = await deps.fastMode.apply(botId, created, fastPlan)
          } catch (error) {
            throw new SessionToolError(
              `session "${created}" was created and is managed, but fast mode could not be turned on and the instruction was not sent: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
          if (result.kind === "refused") {
            throw new SessionToolError(
              `session "${created}" was created and is managed, but fast mode could not be turned on and the instruction was not sent: ${fastModeRefusalText(result.reason)}`,
            )
          }
        }
        await send(mainSessionId, session, {
          text: input.instruction,
          attachments: files,
          mode: "queue",
        })
        return {
          text: `Started session ${created} "${input.title}"; its turn is running.${fastPlan === undefined ? "" : " Fast mode is on."} When it ends, a [session] notice reaches you.`,
          data: { session },
        }
      }
      case "session_fast_mode": {
        const input = parse(schemas.session_fast_mode, args)
        if (!input.enabled) {
          const session = await call.session(input.session_id, {
            kind: "fast-mode",
            enabled: false,
          })
          const result = await deps.fastMode.disable(session.sessionId)
          const changed = result.kind === "changed"
          return {
            text: changed
              ? `Fast mode is off for session ${session.sessionId}.`
              : `Fast mode is already off for session ${session.sessionId}.`,
            data: {
              fastMode: { sessionId: session.sessionId, enabled: false, changed },
            },
          }
        }
        let planned: Extract<FastModePlan, { readonly kind: "ready" }> | undefined
        const session = await call.session(
          input.session_id,
          { kind: "fast-mode", enabled: true },
          async (found) => {
            const model = deps.fastMode.sessionModel(await deps.sources.observe(found.sessionId))
            const plan = await deps.fastMode.plan(botId, model)
            if (plan.kind === "refused") {
              throw new SessionToolError(`fast_mode: ${fastModeRefusalText(plan.reason)}`)
            }
            planned = plan
          },
        )
        if (planned === undefined) {
          throw new SessionToolError("fast mode could not be checked for this session")
        }
        const result = await deps.fastMode.apply(botId, session.sessionId, planned)
        if (result.kind === "refused") {
          throw new SessionToolError(`fast_mode: ${fastModeRefusalText(result.reason)}`)
        }
        const changed = result.kind === "changed"
        return {
          text: changed
            ? `Fast mode is on for session ${session.sessionId}.`
            : `Fast mode is already on for session ${session.sessionId}.`,
          data: {
            fastMode: { sessionId: session.sessionId, enabled: true, changed },
          },
        }
      }
      case "session_send": {
        const input = parse(schemas.session_send, args)
        const session = await call.session(input.session_id, {
          kind: "send",
          message: input.message,
          mode: input.mode ?? "queue",
          ...(input.subagent === undefined ? {} : { subagent: input.subagent }),
        })
        if (input.subagent !== undefined) {
          return sendToSubagent(mainSessionId, session, input.subagent, input)
        }
        await send(mainSessionId, session, {
          text: input.message,
          attachments: await deps.attachments(botId, pathsOf(input.attachments)),
          mode: input.mode ?? "queue",
        })
        return { text: `Sent to session ${session.sessionId}.`, data: { sent: session.sessionId } }
      }
      case "session_read":
        return read(call, parse(schemas.session_read, args))
      case "session_answer": {
        const input = parse(schemas.session_answer, args)
        const session = await call.session(
          input.session_id,
          { kind: "answer", interactionId: input.interaction_id },
          (found) => {
            answerOf(waitingIn(found, input.interaction_id), input)
          },
        )
        const interaction = waitingIn(session, input.interaction_id)
        const result = await deps.answer(
          session.sessionId,
          interaction.id,
          answerOf(interaction, input),
        )
        if (!result.accepted) throw new SessionToolError(result.message)
        return { text: "Answered.", data: { answered: interaction.id } }
      }
      case "session_stop": {
        const input = parse(schemas.session_stop, args)
        const session = await call.session(input.session_id, {
          kind: "stop",
          ...(input.subagent === undefined ? {} : { subagent: input.subagent }),
        })
        if (input.subagent !== undefined) {
          return stopSubagent(mainSessionId, session, input.subagent)
        }
        if (deps.activity(session.sessionId) !== "running") {
          return { text: "It runs no turn.", data: { stopped: false } }
        }
        deps.follow.stopping(session.sessionId)
        deps.stop(session.sessionId)
        return { text: "Stopped its turn.", data: { stopped: true } }
      }
      case "session_fetch": {
        const input = parse(schemas.session_fetch, args)
        const session = await call.session(input.session_id, {
          kind: "fetch",
          attachmentId: input.attachment_id,
          ...(input.subagent === undefined ? {} : { subagent: input.subagent }),
        })
        return fetchFile(session, input)
      }
      case "session_list": {
        parse(schemas.session_list, args)
        const listing = deps.workspace.listing(mainSessionId)
        const shown = listing.kind === "shown"
        const sessions = deps.sessions
          .list(botId)
          .filter((session) => shown || session.target.kind === "bot")
        const contexts = await Promise.all(sessions.map(contextOf))
        const workspaces = shown ? deps.workspaces(botId) : []
        const { main, delegates } = deps.models(botId)
        const fastMode = await deps.fastMode.listing(botId, [
          main,
          ...delegates,
          ...workspaces.map(({ grant }) => grant.model),
        ])
        return {
          text: [
            sessions.length === 0 ? "You manage no sessions." : "Sessions you manage:",
            ...sessions.map((session, index) =>
              describe(session, contexts[index] as ListedContext),
            ),
            ...(listing.kind === "hidden"
              ? [listing.reason]
              : workspaces.length === 0
                ? []
                : [
                    'Workspaces you may start sessions in (target "workspace:<id>"; omitting model there uses the Workspace\'s model):',
                    ...workspaces.map(describeWorkspace),
                  ]),
            `Models for session_start: omit model for your main model (${modelIdOf(main)})${delegates.length === 0 ? "; you have no delegate models" : `, or one of your delegates: ${delegates.map(modelIdOf).join(", ")}`}.`,
            fastModeListingText(fastMode),
          ].join("\n"),
          data: {
            sessions: sessions.map((session, index) => ({
              ...session,
              state: listedStateOf(session),
              ...contextData(contexts[index] as ListedContext),
            })),
            workspaces: workspaces.map(({ grant, workspace }) => ({
              ...workspace,
              agentPreset: grant.agentPreset,
              permission: grant.permission,
              model: modelIdOf(grant.model),
            })),
            models: { main: modelIdOf(main), delegates: delegates.map(modelIdOf) },
            fastMode,
          },
        }
      }
      case "session_release": {
        const input = parse(schemas.session_release, args)
        const session = await call.session(input.session_id, { kind: "release" })
        await deps.sessions.release(botId, session.sessionId, "main")
        return { text: "Released.", data: { released: session.sessionId } }
      }
    }
  }

  return {
    available: (botId, token, agentId) => deps.refusal(botId, token, agentId) === undefined,
    async call(botId, token, request, signal) {
      const refused = deps.refusal(botId, token, request.agentId)
      if (refused !== undefined) throw new SessionToolError(refused)
      const call = openManagedCall(
        {
          sessions: deps.sessions,
          gate: deps.workspace,
          hostTrafficRefusal: deps.hostTrafficRefusal,
        },
        { botId, mainSessionId: request.agentId, signal },
      )
      try {
        return await run(call, request.tool, request.args)
      } finally {
        call.close()
      }
    },
  }
}
