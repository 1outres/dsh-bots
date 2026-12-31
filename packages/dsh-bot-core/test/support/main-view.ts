import type {
  ChatAssistantStep,
  ChatToolData,
  ChatTurnData,
  ChatTurnDataKind,
  TurnChatSnapshot,
  UseTurnChat,
} from "../../src/client/dsh/chat"
import type { MainTimelineProps } from "../../src/client/main-view/MainTimeline"
import { constant } from "../../src/client/observable"
import type { LoggedEvent, SessionLog } from "../../src/host/conversations/history"
import { bot, t, value } from "./client"

export interface FakeTurnChat {
  readonly steps?: Readonly<Record<number, readonly ChatAssistantStep[]>>
  readonly tools?: Readonly<Record<number, readonly ChatToolData[]>>
}

const EMPTY: readonly never[] = []

export function fakeChat(fake: FakeTurnChat = {}): UseTurnChat {
  const sources = new Map<string, ReturnType<typeof sourceOf>>()
  const sourceOf = (data: readonly unknown[]) => ({
    getSnapshot: () => data,
    subscribe: () => () => {},
  })
  const snapshot: TurnChatSnapshot = {
    nodes: {
      turnDataSource<Kind extends ChatTurnDataKind>(turn: number, kind: Kind) {
        const key = `${turn}:${kind}`
        const data = (kind === "tool-call" ? fake.tools?.[turn] : fake.steps?.[turn]) ?? EMPTY
        const known = sources.get(key) ?? sourceOf(data)
        sources.set(key, known)
        return known as {
          getSnapshot(): readonly ChatTurnData[Kind][]
          subscribe(listener: () => void): () => void
        }
      },
    },
  }
  return (selector) => selector(snapshot)
}

export function timelineProps(
  overrides: Partial<MainTimelineProps> = {},
): Omit<MainTimelineProps, "feed"> {
  return {
    t,
    bot: bot("x", "m"),
    images: { load: () => new Promise<string>(() => {}), dispose() {} },
    presentedImages: { load: () => new Promise<string | undefined>(() => {}), dispose() {} },
    sessionId: "m",
    useChat: fakeChat(),
    connectors: [],
    decide: async () => ({ kind: "unreachable", failure: "connection" }),
    readPending: async () => ({ ok: true }),
    discardPending: async () => ({ ok: true }),
    reading: { state: "ready", revision: 0, manual: false, unread: 0, canMarkUnread: false },
    attention: constant({ visible: true, focused: true }),
    acknowledge: async () => {},
    reportFollowing() {},
    openFile() {},
    sendText: async () => ({ sent: true, sessionId: "m", mode: "steer" }),
    ...overrides,
  }
}

export { value }

export interface LogBuilder {
  readonly events: LoggedEvent[]
  log(): SessionLog
  turnStart(turn: number): LoggedEvent
  turnEnd(turn: number, reason?: unknown): LoggedEvent
  user(id: string, content: unknown[], source?: Record<string, unknown>): LoggedEvent
  notice(id: string, kind: string, summary: string, text?: string, detail?: unknown): LoggedEvent
  context(id: string): LoggedEvent
  assistant(id: string, content: unknown[], turn?: number): LoggedEvent
  call(callId: string, name: string, args: unknown, turn?: number): LoggedEvent
  result(
    callId: string,
    options?: { readonly isError?: boolean; readonly content?: unknown[]; readonly meta?: unknown },
  ): LoggedEvent
  present(turn: number, files: unknown[]): LoggedEvent
  splice(target: string, start: number, removedCount: number, inserted: unknown[]): LoggedEvent
}

export const ANSWER = (answers: unknown[]) => [{ type: "text", text: JSON.stringify({ answers }) }]

export function logBuilder(): LogBuilder {
  const events: LoggedEvent[] = []
  let seq = 0
  const push = (type: string, data: unknown, surfaceOp?: string) => {
    seq += 1
    events.push({
      type,
      seq,
      time: 1000 + seq,
      data,
      ...(surfaceOp === undefined ? {} : { surfaceOp }),
    })
    return events.at(-1) as LoggedEvent
  }
  return {
    events,
    log: (): SessionLog => ({ inheritedEventCount: 0, events: [...events] }),
    turnStart: (turn) => push("turn/start", { turn }),
    turnEnd: (turn, reason = { kind: "completed" }) => push("turn/end", { turn, reason }),
    user: (id, content, source = { kind: "user" }) =>
      push("user/message", { id, role: "user", content, source }, "append"),
    notice: (id, kind, summary, text = "background", detail) =>
      push(
        "user/message",
        {
          id,
          role: "user",
          content: [{ type: "text", text }],
          source: { kind, form: "notice", summary, ...(detail === undefined ? {} : { detail }) },
        },
        "append",
      ),
    context: (id) =>
      push(
        "user/message",
        {
          id,
          role: "user",
          content: [{ type: "text", text: "<system-reminder>" }],
          source: { kind: "time-context" },
        },
        "append",
      ),
    assistant: (id, content, turn = 1) =>
      push("assistant/message", { turn, message: { id, role: "assistant", content } }, "append"),
    call: (callId, name, args, turn = 1) =>
      push("tool/call", {
        turn,
        step: 1,
        callId,
        name,
        arguments: typeof args === "string" ? args : JSON.stringify(args),
      }),
    result: (callId, options = {}) =>
      push("tool/result", {
        turn: 1,
        step: 1,
        message: {
          role: "tool",
          source: { kind: "tool", callId },
          toolCallId: callId,
          content: options.content ?? [],
          isError: options.isError === true,
          id: `result-${callId}`,
        },
        ...(options.meta === undefined ? {} : { meta: options.meta }),
      }),
    present: (turn, files) => push("deliverables/presented", { turn, files }),
    splice: (target, start, removedCount, inserted) =>
      push("agent/inbox/spliced", {
        target,
        start,
        ...(removedCount === 0 ? {} : { removedCount }),
        inserted,
      }),
  }
}

export const message = (
  id: string,
  text: string,
  source: Record<string, unknown> = { kind: "user" },
) => ({
  id,
  role: "user",
  content: [{ type: "text", text }],
  source,
})
