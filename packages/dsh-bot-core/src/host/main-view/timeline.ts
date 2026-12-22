import { formatBytes } from "../../shared/bytes"
import type {
  MainAnswerOutcome,
  MainBotQuestion,
  MainMessageAuthor,
  MainNotice,
  MainNoticeKind,
  MainPendingMessage,
  MainPendingMode,
  MainPresentedFile,
  MainQuestionAnswer,
  MainQuestionAnswerPart,
  MainQuestionOption,
  MainQuestionPrompt,
  MainRunningTurn,
  MainTimelineFile,
  MainTimelineImage,
  MainTimelineItem,
  MainTurnActivity,
  MainTurnOutcome,
} from "../../shared/main-view"
import { type AssistantBlock, replyOf, type TurnEndReason } from "../channels/feed"
import { type HeldQueue, offered, settled, spokenOf } from "../channels/held-queue"
import { PRESENTED_EVENT } from "../channels/presented"
import { silencerCallsOf } from "../channels/stay-silent"
import type { LoggedEvent, SessionLog } from "../conversations/history"
import { parseNoticeDetail } from "../notices/detail"
import { personTextOf } from "./origin"

const MAINTENANCE_SOURCE = "bot-main"

const ASK_USER_QUESTION = "ask_user_question"

export const NOTICE_KIND_OF_SOURCE: ReadonlyMap<string, MainNoticeKind> = new Map([
  ["bot-schedule", "schedule"],
  ["bot-connector", "connector"],
  ["bot-connector-event", "connector-event"],
  ["bot-heartbeat", "heartbeat"],
  ["bot-session", "session"],
  ["bot-space", "space"],
  ["bot-peer", "peer"],
  ["bot-peer-status", "peer"],
  ["bot-peer-session", "peer"],
  ["bot-file", "file"],
  ["bot-notes", "notes"],
  ["bot-skills", "skills"],
])

const PENDING_MODE_OF_TARGET: ReadonlyMap<string, MainPendingMode> = new Map([
  ["next-step", "steer"],
  ["next-turn", "queue"],
])

interface FoldedApproval {
  readonly kind: "approval"
  readonly id: string
  readonly sessionId: string
  readonly seq: number
  readonly at: number
  readonly actionId: string
}

export type FoldedItem = Exclude<MainTimelineItem, { readonly kind: "approval" }> | FoldedApproval

export interface MainInbox {
  readonly steer: readonly MainPendingMessage[]
  readonly queue: readonly MainPendingMessage[]
}

const EMPTY_INBOX: MainInbox = { steer: [], queue: [] }

type TurnKind = "pending" | "shown" | "maintenance"

interface RunningTurn {
  readonly turn: number
  readonly startedAt: number
  readonly kind: TurnKind
  readonly silent: boolean
  readonly silencers: readonly string[]
  readonly held: HeldQueue<FoldedItem>
  readonly toolCalls: number
  readonly waits: readonly QuestionWait[]
}

interface QuestionWait {
  readonly callId: string
  readonly askedAt: number
  readonly answeredAt?: number
}

export interface TimelineFold {
  readonly sessionId: string
  readonly running: RunningTurn | undefined
  readonly asked: ReadonlySet<string>
  readonly inbox: MainInbox
}

export interface Folded {
  readonly fold: TimelineFold
  readonly items: readonly FoldedItem[]
}

export const emptyFold = (sessionId: string): TimelineFold => ({
  sessionId,
  running: undefined,
  asked: new Set(),
  inbox: EMPTY_INBOX,
})

export function runningOf(fold: TimelineFold): MainRunningTurn | undefined {
  const running = fold.running
  if (running?.kind !== "shown") return undefined
  return {
    sessionId: fold.sessionId,
    turn: running.turn,
    startedAt: running.startedAt,
    silent: running.silent,
  }
}

export const sameRunning = (a: MainRunningTurn | undefined, b: MainRunningTurn | undefined) =>
  a?.sessionId === b?.sessionId &&
  a?.turn === b?.turn &&
  a?.startedAt === b?.startedAt &&
  a?.silent === b?.silent

export const pendingOf = (fold: TimelineFold): readonly MainPendingMessage[] => [
  ...fold.inbox.steer,
  ...fold.inbox.queue,
]

export const samePending = (
  a: readonly MainPendingMessage[],
  b: readonly MainPendingMessage[],
): boolean =>
  a.length === b.length &&
  a.every((message, index) => {
    const other = b[index]
    return (
      other !== undefined &&
      message.id === other.id &&
      message.mode === other.mode &&
      message.text === other.text
    )
  })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

function jsonOf(value: unknown): unknown {
  if (typeof value !== "string") return undefined
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function blocksOf(message: Record<string, unknown>): readonly Record<string, unknown>[] {
  const content = message.content
  return Array.isArray(content) ? content.filter(isRecord) : []
}

function imageOf(block: Record<string, unknown>): MainTimelineImage | undefined {
  const attachment = block.attachment
  if (block.type !== "image" || !isRecord(attachment)) return undefined
  const attachmentId = stringOf(attachment.attachmentId)
  const mediaType = stringOf(attachment.mediaType)
  const bytes = numberOf(attachment.bytes)
  const width = numberOf(attachment.width)
  const height = numberOf(attachment.height)
  if (
    attachmentId === undefined ||
    mediaType === undefined ||
    bytes === undefined ||
    width === undefined ||
    height === undefined
  ) {
    return undefined
  }
  const name = stringOf(attachment.name)
  return { attachmentId, mediaType, bytes, width, height, ...(name === undefined ? {} : { name }) }
}

function fileOf(block: Record<string, unknown>): MainTimelineFile | undefined {
  const attachment = block.attachment
  if (block.type !== "file" || !isRecord(attachment)) return undefined
  const name = stringOf(attachment.name)
  const bytes = numberOf(attachment.bytes)
  return name === undefined || bytes === undefined ? undefined : { name, size: formatBytes(bytes) }
}

const texts = (blocks: readonly Record<string, unknown>[]) =>
  blocks.flatMap((block) => {
    const text = block.type === "text" ? stringOf(block.text) : undefined
    return text === undefined || text.trim() === "" ? [] : [text.trim()]
  })

interface SpokenText {
  readonly author: MainMessageAuthor
  readonly text: string
  readonly images: readonly MainTimelineImage[]
  readonly files: readonly MainTimelineFile[]
}

function spokenOfMessage(message: Record<string, unknown>): SpokenText {
  const blocks = blocksOf(message)
  const spoken = personTextOf(texts(blocks).join("\n\n"))
  return {
    author: spoken.author,
    text: spoken.text,
    images: blocks.flatMap((block) => imageOf(block) ?? []),
    files: [...blocks.flatMap((block) => fileOf(block) ?? []), ...spoken.saved],
  }
}

function personItem(
  sessionId: string,
  event: LoggedEvent,
  message: Record<string, unknown>,
): FoldedItem | undefined {
  const id = stringOf(message.id)
  if (id === undefined) return undefined
  const requestId = isRecord(message.source) ? stringOf(message.source.rpcId) : undefined
  return {
    kind: "person",
    id,
    sessionId,
    seq: event.seq,
    at: event.time,
    ...(requestId === undefined ? {} : { requestId }),
    ...spokenOfMessage(message),
  }
}

function pendingItem(
  sessionId: string,
  event: LoggedEvent,
  value: unknown,
  mode: MainPendingMode,
): readonly MainPendingMessage[] {
  if (!isRecord(value) || value.role !== "user") return []
  if (!isRecord(value.source) || value.source.kind !== "user") return []
  const id = stringOf(value.id)
  if (id === undefined) return []
  const requestId = stringOf(value.source.rpcId)
  return [
    {
      id,
      sessionId,
      at: event.time,
      mode,
      ...(requestId === undefined ? {} : { requestId }),
      ...spokenOfMessage(value),
    },
  ]
}

function noticeItem(
  sessionId: string,
  event: LoggedEvent,
  message: Record<string, unknown>,
): MainNotice | undefined {
  const id = stringOf(message.id)
  if (id === undefined || !isRecord(message.source)) return undefined
  if (stringOf(message.source.form) !== "notice") return undefined
  const source = stringOf(message.source.kind)
  const notice = source === undefined ? undefined : NOTICE_KIND_OF_SOURCE.get(source)
  if (notice === undefined) return undefined
  const detail = parseNoticeDetail(message.source.detail)
  return {
    kind: "notice",
    id,
    sessionId,
    seq: event.seq,
    at: event.time,
    notice,
    ...(detail === undefined ? {} : { detail }),
  }
}

function optionsOf(value: unknown): readonly MainQuestionOption[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value)) return undefined
  const options: MainQuestionOption[] = []
  for (const entry of value) {
    if (!isRecord(entry)) return undefined
    const label = stringOf(entry.label)
    if (label === undefined) return undefined
    const description = stringOf(entry.description)?.trim()
    options.push({
      label,
      ...(description === undefined || description === "" ? {} : { description }),
    })
  }
  return options
}

function questionPromptsOf(value: unknown): readonly MainQuestionPrompt[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.questions)) return undefined
  const questions: MainQuestionPrompt[] = []
  for (const entry of value.questions) {
    if (!isRecord(entry)) return undefined
    const id = stringOf(entry.id)
    const question = stringOf(entry.question)
    const options = optionsOf(entry.options)
    if (id === undefined || question === undefined || options === undefined) return undefined
    const header = stringOf(entry.header)?.trim()
    questions.push({
      id,
      question,
      options,
      multiSelect: entry.multi_select === true,
      ...(header === undefined || header === "" ? {} : { header }),
    })
  }
  return questions.length === 0 ? undefined : questions
}

function questionItem(
  sessionId: string,
  event: LoggedEvent,
  data: Record<string, unknown>,
): MainBotQuestion | undefined {
  const callId = stringOf(data.callId)
  if (callId === undefined || stringOf(data.name) !== ASK_USER_QUESTION) return undefined
  const questions = questionPromptsOf(jsonOf(data.arguments))
  if (questions === undefined) return undefined
  return {
    kind: "question",
    id: `${sessionId}#question-${callId}`,
    sessionId,
    seq: event.seq,
    at: event.time,
    callId,
    questions,
  }
}

function answerPartsOf(value: unknown): readonly MainQuestionAnswerPart[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.answers)) return undefined
  const parts: MainQuestionAnswerPart[] = []
  for (const entry of value.answers) {
    if (!isRecord(entry)) return undefined
    const id = stringOf(entry.id)
    const selected = entry.selected
    if (id === undefined || !Array.isArray(selected)) return undefined
    const labels: string[] = []
    for (const label of selected) {
      if (typeof label !== "string") return undefined
      labels.push(label)
    }
    const custom = stringOf(entry.custom)
    parts.push({ id, selected: labels, ...(custom === undefined ? {} : { custom }) })
  }
  return parts
}

function answerOutcomeOf(message: Record<string, unknown>): MainAnswerOutcome | undefined {
  const blocks = blocksOf(message)
  if (message.isError === true) {
    const text = texts(blocks).join("\n\n")
    return text === "" ? undefined : { kind: "unanswered", message: text }
  }
  const answers = answerPartsOf(jsonOf(texts(blocks).join("\n\n")))
  return answers === undefined ? undefined : { kind: "answered", answers }
}

function answerItem(
  sessionId: string,
  event: LoggedEvent,
  message: Record<string, unknown>,
  callId: string,
): MainQuestionAnswer | undefined {
  const outcome = answerOutcomeOf(message)
  if (outcome === undefined) return undefined
  return {
    kind: "answer",
    id: `${sessionId}#answer-${callId}`,
    sessionId,
    seq: event.seq,
    at: event.time,
    callId,
    outcome,
  }
}

function approvalItem(
  sessionId: string,
  event: LoggedEvent,
  callId: string,
  data: Record<string, unknown>,
): FoldedApproval | undefined {
  const actionId = isRecord(data.meta) ? stringOf(data.meta.actionId) : undefined
  if (actionId === undefined) return undefined
  return {
    kind: "approval",
    id: `${sessionId}#approval-${callId}`,
    sessionId,
    seq: event.seq,
    at: event.time,
    actionId,
  }
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

function presentedOf(data: unknown): readonly MainPresentedFile[] {
  if (!isRecord(data) || !Array.isArray(data.files)) return []
  return data.files.filter(isRecord).flatMap((file): MainPresentedFile[] => {
    const path = stringOf(file.path)
    if (path === undefined) return []
    const description = stringOf(file.description)?.trim()
    return [
      {
        path,
        name: baseName(path),
        ...(description === undefined || description === "" ? {} : { description }),
      },
    ]
  })
}

function turnNumberOf(data: unknown): number | undefined {
  return isRecord(data) ? numberOf(data.turn) : undefined
}

const withRunning = (fold: TimelineFold, running: RunningTurn | undefined): TimelineFold => ({
  ...fold,
  running,
})

function classified(running: RunningTurn | undefined, kind: Exclude<TurnKind, "pending">) {
  return running === undefined || running.kind !== "pending" ? running : { ...running, kind }
}

const seen = (running: RunningTurn | undefined) =>
  running === undefined || (running.kind === "shown" && !running.silent)

function assistantBlocksOf(message: Record<string, unknown>): readonly AssistantBlock[] {
  return blocksOf(message).map((block) => {
    const text = stringOf(block.text)
    const id = stringOf(block.id)
    const name = stringOf(block.name)
    return {
      type: String(block.type),
      ...(text === undefined ? {} : { text }),
      ...(id === undefined ? {} : { id }),
      ...(name === undefined ? {} : { name }),
    }
  })
}

const unchanged = (fold: TimelineFold): Folded => ({ fold, items: [] })

function withoutRead(inbox: MainInbox, id: string | undefined): MainInbox {
  if (id === undefined) return inbox
  const steer = inbox.steer.filter((message) => message.id !== id)
  const queue = inbox.queue.filter((message) => message.id !== id)
  return steer.length === inbox.steer.length && queue.length === inbox.queue.length
    ? inbox
    : { steer, queue }
}

function onUser(fold: TimelineFold, event: LoggedEvent): Folded {
  const message = event.data
  if (!isRecord(message) || !isRecord(message.source)) return unchanged(fold)
  const source = stringOf(message.source.kind)
  const running = classified(fold.running, source === MAINTENANCE_SOURCE ? "maintenance" : "shown")
  const next: TimelineFold = {
    ...withRunning(fold, running),
    inbox: withoutRead(fold.inbox, stringOf(message.id)),
  }
  if (message.role !== "user") return unchanged(next)
  if (stringOf(message.source.form) === "notice") {
    const item = noticeItem(fold.sessionId, event, message)
    return { fold: next, items: item === undefined ? [] : [item] }
  }
  if (source !== "user") return unchanged(next)
  const item = personItem(fold.sessionId, event, message)
  return { fold: next, items: item === undefined ? [] : [item] }
}

function onSplice(fold: TimelineFold, event: LoggedEvent): Folded {
  const data = event.data
  if (!isRecord(data)) return unchanged(fold)
  const target = stringOf(data.target)
  const mode = target === undefined ? undefined : PENDING_MODE_OF_TARGET.get(target)
  const start = numberOf(data.start)
  const removedCount = data.removedCount === undefined ? 0 : numberOf(data.removedCount)
  if (mode === undefined || start === undefined || removedCount === undefined)
    return unchanged(fold)
  if (!Array.isArray(data.inserted)) return unchanged(fold)
  const current = mode === "steer" ? fold.inbox.steer : fold.inbox.queue
  if (start < 0 || removedCount < 0 || start + removedCount > current.length) return unchanged(fold)
  const inserted = data.inserted.flatMap((value) => pendingItem(fold.sessionId, event, value, mode))
  const next = [...current.slice(0, start), ...inserted, ...current.slice(start + removedCount)]
  return {
    fold: {
      ...fold,
      inbox: mode === "steer" ? { ...fold.inbox, steer: next } : { ...fold.inbox, queue: next },
    },
    items: [],
  }
}

function replyItemOf(
  sessionId: string,
  event: LoggedEvent,
  data: Record<string, unknown>,
  message: Record<string, unknown>,
  blocks: readonly AssistantBlock[],
): FoldedItem | undefined {
  const id = stringOf(message.id)
  if (id === undefined) return undefined
  const reply = replyOf({
    message: { id, content: blocks },
    ...(data.interrupted === true ? { interrupted: true as const } : {}),
  })
  if (reply === undefined) return undefined
  return {
    kind: "reply",
    id: reply.id,
    sessionId,
    seq: event.seq,
    at: event.time,
    text: reply.text,
    interrupted: reply.interrupted,
    undelivered: [],
  }
}

function onAssistant(fold: TimelineFold, event: LoggedEvent): Folded {
  const data = event.data
  if (!isRecord(data) || !isRecord(data.message)) return unchanged(fold)
  const running = classified(fold.running, "shown")
  const blocks = assistantBlocksOf(data.message)
  const item = seen(running)
    ? replyItemOf(fold.sessionId, event, data, data.message, blocks)
    : undefined
  if (running === undefined) return { fold, items: item === undefined ? [] : [item] }
  const silencers = silencerCallsOf(blocks)
  const listening = { ...running, silencers: [...running.silencers, ...silencers] }
  if (item === undefined) return unchanged(withRunning(fold, listening))
  const { queue, spoken } = offered(running.held, item, silencers)
  return { fold: withRunning(fold, { ...listening, held: queue }), items: spoken }
}

function onToolCall(fold: TimelineFold, event: LoggedEvent): Folded {
  const data = event.data
  if (!isRecord(data)) return unchanged(fold)
  const counted =
    fold.running === undefined
      ? fold
      : withRunning(fold, { ...fold.running, toolCalls: fold.running.toolCalls + 1 })
  const item = questionItem(fold.sessionId, event, data)
  if (item === undefined) return unchanged(counted)
  const waiting =
    counted.running === undefined
      ? counted
      : withRunning(counted, {
          ...counted.running,
          waits: [...counted.running.waits, { callId: item.callId, askedAt: event.time }],
        })
  return {
    fold: { ...waiting, asked: new Set([...waiting.asked, item.callId]) },
    items: seen(fold.running) ? [item] : [],
  }
}

function closeQuestionWait(
  fold: TimelineFold,
  callId: string | undefined,
  at: number,
): TimelineFold {
  const running = fold.running
  if (running === undefined || callId === undefined) return fold
  let changed = false
  const waits = running.waits.map((wait) => {
    if (wait.callId !== callId || wait.answeredAt !== undefined) return wait
    changed = true
    return { ...wait, answeredAt: at }
  })
  return changed ? withRunning(fold, { ...running, waits }) : fold
}

function settleSilence(
  fold: TimelineFold,
  callId: string | undefined,
  message: Record<string, unknown> | undefined,
): Folded {
  const running = fold.running
  if (running === undefined || callId === undefined || message === undefined) return unchanged(fold)
  if (!running.silencers.includes(callId)) return unchanged(fold)
  const silenced = message.isError !== true
  const { queue, spoken } = settled(running.held, { callId, silenced })
  return {
    fold: withRunning(fold, {
      ...running,
      silent: running.silent || silenced,
      silencers: running.silencers.filter((id) => id !== callId),
      held: queue,
    }),
    items: spoken,
  }
}

function onToolResult(fold: TimelineFold, event: LoggedEvent): Folded {
  const data = event.data
  if (!isRecord(data)) return unchanged(fold)
  const message = isRecord(data.message) ? data.message : undefined
  const callId = message === undefined ? undefined : stringOf(message.toolCallId)
  const settledFold = settleSilence(fold, callId, message)
  if (callId === undefined || message === undefined) return settledFold
  const closedFold = closeQuestionWait(settledFold.fold, callId, event.time)
  const items: FoldedItem[] = [...settledFold.items]
  if (closedFold.asked.has(callId)) {
    const answer = answerItem(fold.sessionId, event, message, callId)
    if (answer !== undefined) items.push(answer)
  }
  const approval = approvalItem(fold.sessionId, event, callId, data)
  if (approval !== undefined && seen(closedFold.running)) items.push(approval)
  return { fold: closedFold, items }
}

function reasonOf(value: Record<string, unknown>): TurnEndReason | undefined {
  switch (value.kind) {
    case "completed":
    case "blocked":
    case "max-tokens":
    case "interrupted":
    case "forked":
      return { kind: value.kind }
    case "aborted":
      return {
        kind: "aborted",
        reason: { kind: isRecord(value.reason) ? String(value.reason.kind) : "system" },
      }
    case "error":
      return {
        kind: "error",
        error: {
          message: isRecord(value.error) ? value.error.message : undefined,
          code: isRecord(value.error) ? value.error.code : undefined,
        },
      }
    default:
      return undefined
  }
}

const TOOL_REGISTRY_UNAVAILABLE = "TOOL_REGISTRY_UNAVAILABLE"

const toolRegistryUnavailable =
  /the selected tool registry is unavailable|tool registry is unavailable/i

function failureCodeOf(value: unknown, message: string): string {
  const code = typeof value === "string" ? value.trim() : ""
  if (toolRegistryUnavailable.test(message)) return TOOL_REGISTRY_UNAVAILABLE
  return code === "" ? "UNKNOWN" : code
}

function outcomeOf(reason: TurnEndReason): MainTurnOutcome["outcome"] | undefined {
  switch (reason.kind) {
    case "aborted":
      return {
        kind: "stopped",
        by: reason.reason.kind === "user" ? "user" : "system",
      }
    case "blocked":
      return {
        kind: "failed",
        code: "BLOCKED",
        message: "A hook blocked the turn.",
      }
    case "error": {
      const message =
        typeof reason.error.message === "string" && reason.error.message.trim().length > 0
          ? reason.error.message.trim()
          : "The turn failed."
      return {
        kind: "failed",
        code: failureCodeOf(reason.error.code, message),
        message,
      }
    }
    case "max-tokens":
      return {
        kind: "failed",
        code: "MAX_TOKENS",
        message: "The reply stopped at the model's output limit.",
      }
    case "completed":
    case "interrupted":
    case "forked":
      return undefined
  }
}

function waitingMsOf(running: RunningTurn, endedAt: number): number {
  const intervals = running.waits
    .map((wait) => ({
      start: Math.max(running.startedAt, wait.askedAt),
      end: Math.min(endedAt, wait.answeredAt ?? endedAt),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start)
  let total = 0
  let current: { start: number; end: number } | undefined
  for (const interval of intervals) {
    if (current === undefined) {
      current = interval
      continue
    }
    if (interval.start <= current.end) {
      current = { ...current, end: Math.max(current.end, interval.end) }
      continue
    }
    total += current.end - current.start
    current = interval
  }
  return current === undefined ? 0 : total + current.end - current.start
}

function activityOf(
  sessionId: string,
  event: LoggedEvent,
  running: RunningTurn,
): MainTurnActivity | undefined {
  if (running.kind !== "shown" || running.silent || running.toolCalls === 0) return undefined
  return {
    kind: "activity",
    id: `${sessionId}#activity-${running.turn}`,
    sessionId,
    seq: event.seq,
    at: event.time,
    turn: running.turn,
    startedAt: running.startedAt,
    endedAt: event.time,
    waitingMs: waitingMsOf(running, event.time),
    toolCalls: running.toolCalls,
  }
}

function onTurnEnd(fold: TimelineFold, event: LoggedEvent): Folded {
  const running = fold.running
  const data = event.data
  const turn = turnNumberOf(data)
  if (running === undefined || turn !== running.turn) return unchanged(fold)
  const next = withRunning(fold, undefined)
  const activity = activityOf(fold.sessionId, event, running)
  const reason =
    running.kind === "shown" && isRecord(data) && isRecord(data.reason)
      ? reasonOf(data.reason)
      : undefined
  const outcome = reason === undefined ? undefined : outcomeOf(reason)
  if (outcome === undefined) return { fold: next, items: activity === undefined ? [] : [activity] }
  const turnItem: MainTurnOutcome | undefined = {
    kind: "turn",
    id: `${fold.sessionId}#turn-${turn}`,
    sessionId: fold.sessionId,
    seq: event.seq,
    at: event.time,
    outcome,
  }
  return {
    fold: next,
    items: [
      ...spokenOf(running.held),
      ...(activity === undefined ? [] : [activity]),
      ...(turnItem === undefined ? [] : [turnItem]),
    ],
  }
}

export function foldEvent(fold: TimelineFold, event: LoggedEvent): Folded {
  switch (event.type) {
    case "turn/start": {
      const turn = turnNumberOf(event.data)
      return turn === undefined
        ? unchanged(fold)
        : {
            fold: withRunning(fold, {
              turn,
              startedAt: event.time,
              kind: "pending",
              silent: false,
              silencers: [],
              held: [],
              toolCalls: 0,
              waits: [],
            }),
            items: [],
          }
    }
    case "turn/end":
      return onTurnEnd(fold, event)
    case "user/message":
      return event.surfaceOp === "append" ? onUser(fold, event) : unchanged(fold)
    case "assistant/message":
      return event.surfaceOp === "append" ? onAssistant(fold, event) : unchanged(fold)
    case "tool/call":
      return onToolCall(fold, event)
    case "tool/result":
      return onToolResult(fold, event)
    case "agent/inbox/spliced":
      return onSplice(fold, event)
    case PRESENTED_EVENT: {
      const files = presentedOf(event.data)
      if (files.length === 0 || !seen(fold.running)) return unchanged(fold)
      return {
        fold,
        items: [
          {
            kind: "presented",
            id: `${fold.sessionId}#${event.seq}`,
            sessionId: fold.sessionId,
            seq: event.seq,
            at: event.time,
            files,
          },
        ],
      }
    }
    default:
      return unchanged(fold)
  }
}

export interface Timeline {
  readonly fold: TimelineFold
  readonly items: readonly FoldedItem[]
  readonly cursor: number
}

export function timelineOf(sessionId: string, log: SessionLog, until?: number): Timeline {
  let fold = emptyFold(sessionId)
  const items: FoldedItem[] = []
  let cursor = -1
  for (const event of log.events) {
    cursor = Math.max(cursor, event.seq)
    if (event.seq < log.inheritedEventCount) continue
    if (until !== undefined && event.time > until) break
    const folded = foldEvent(fold, event)
    fold = folded.fold
    items.push(...folded.items)
  }
  return { fold, items, cursor }
}
