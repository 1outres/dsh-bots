import type { BotReadingReady, BotReadingView } from "../../shared/reading"
import type { FoldedItem } from "../main-view/timeline"
import { isAfter, type ReadingCursor } from "./record"

export type CountedKind =
  | { readonly kind: "reply" }
  | { readonly kind: "presented" }
  | { readonly kind: "question"; readonly callId: string }
  | { readonly kind: "approval"; readonly actionId: string }
  | { readonly kind: "turn" }

export interface CountedItem {
  readonly id: string
  readonly sessionId: string
  readonly seq: number
  readonly kind: CountedKind
}

export interface ReadingItems {
  readonly items: readonly CountedItem[]
  readonly answered: ReadonlySet<string>
}

export const emptyReadingItems = (): ReadingItems => ({ items: [], answered: new Set() })

const answerKey = (sessionId: string, callId: string) => `${sessionId}\u0000${callId}`

const countedKindOf = (item: FoldedItem): CountedKind | undefined => {
  switch (item.kind) {
    case "reply":
      return { kind: "reply" }
    case "presented":
      return { kind: "presented" }
    case "question":
      return { kind: "question", callId: item.callId }
    case "approval":
      return { kind: "approval", actionId: item.actionId }
    case "turn":
      return item.outcome.kind === "failed" ? { kind: "turn" } : undefined
    default:
      return undefined
  }
}

export function addFolded(state: ReadingItems, folded: readonly FoldedItem[]): ReadingItems {
  let items: CountedItem[] | undefined
  let answered: Set<string> | undefined
  for (const item of folded) {
    if (item.kind === "answer") {
      const key = answerKey(item.sessionId, item.callId)
      if (answered === undefined) answered = new Set(state.answered)
      answered.add(key)
      continue
    }
    const kind = countedKindOf(item)
    if (kind === undefined) continue
    if (items === undefined) items = [...state.items]
    items.push({ id: item.id, sessionId: item.sessionId, seq: item.seq, kind })
  }
  if (items === undefined && answered === undefined) return state
  return {
    items: items ?? state.items,
    answered: answered ?? state.answered,
  }
}

export function countableOf(
  state: ReadingItems,
  approvalPending: (actionId: string) => boolean,
): readonly CountedItem[] {
  return state.items.filter((item) => {
    switch (item.kind.kind) {
      case "question":
        return !state.answered.has(answerKey(item.sessionId, item.kind.callId))
      case "approval":
        return approvalPending(item.kind.actionId)
      default:
        return true
    }
  })
}

export function unreadOf(
  state: ReadingItems,
  read: ReadingCursor,
  mains: readonly string[],
  approvalPending: (actionId: string) => boolean,
): readonly CountedItem[] {
  return countableOf(state, approvalPending).filter((item) => isAfter(item, read, mains))
}

export interface ReadingCounts {
  readonly unread: number
  readonly first?: CountedItem
  readonly canMarkUnread: boolean
}

export function readingCounts(
  state: ReadingItems,
  read: ReadingCursor,
  mains: readonly string[],
  approvalPending: (actionId: string) => boolean,
): ReadingCounts {
  const countable = countableOf(state, approvalPending)
  const unread = countable.filter((item) => isAfter(item, read, mains))
  const first = unread[0]
  return {
    unread: unread.length,
    ...(first === undefined ? {} : { first }),
    canMarkUnread: unread.length === 0 && countable.length > 0,
  }
}

export function readingView(
  state: ReadingItems,
  read: ReadingCursor,
  mains: readonly string[],
  approvalPending: (actionId: string) => boolean,
  revision: number,
  manual: boolean,
): BotReadingReady {
  const counts = readingCounts(state, read, mains, approvalPending)
  return {
    state: "ready",
    revision,
    manual,
    unread: counts.unread,
    ...(counts.first === undefined
      ? {}
      : {
          first: {
            id: counts.first.id,
            sessionId: counts.first.sessionId,
            seq: counts.first.seq,
          },
        }),
    canMarkUnread: counts.canMarkUnread,
  }
}

export function sameReadingView(left: BotReadingView, right: BotReadingView): boolean {
  if (left.state !== right.state) return false
  if (left.state !== "ready" || right.state !== "ready") return true
  return (
    left.revision === right.revision &&
    left.manual === right.manual &&
    left.unread === right.unread &&
    left.canMarkUnread === right.canMarkUnread &&
    left.first?.id === right.first?.id &&
    left.first?.sessionId === right.first?.sessionId &&
    left.first?.seq === right.first?.seq
  )
}
