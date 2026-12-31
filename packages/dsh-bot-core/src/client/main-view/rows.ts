import type {
  MainApproval,
  MainBotQuestion,
  MainBotReply,
  MainMessageAuthor,
  MainNotice,
  MainPersonMessage,
  MainPresentedFiles,
  MainQuestionAnswer,
  MainRunningTurn,
  MainTimelineItem,
  MainTurnActivity,
  MainTurnOutcome,
} from "../../shared/main-view"
import type { LineAnchor } from "../reading/line"

export interface StreamingReply {
  readonly kind: "streaming"
  readonly id: string
  readonly at: number
  readonly text: string
}

export type BotEntry =
  | MainBotReply
  | MainPresentedFiles
  | MainBotQuestion
  | MainApproval
  | MainTurnActivity
  | StreamingReply

export type TimelineRow =
  | { readonly kind: "day"; readonly key: string; readonly day: string }
  | {
      readonly kind: "person"
      readonly key: string
      readonly author: MainMessageAuthor
      readonly at: number
      readonly messages: readonly MainPersonMessage[]
    }
  | {
      readonly kind: "bot"
      readonly key: string
      readonly at: number
      readonly entries: readonly BotEntry[]
    }
  | { readonly kind: "turn"; readonly key: string; readonly item: MainTurnOutcome }
  | { readonly kind: "notice"; readonly key: string; readonly item: MainNotice }
  | { readonly kind: "answer"; readonly key: string; readonly item: MainQuestionAnswer }
  | { readonly kind: "unread"; readonly key: string }

export const GROUP_GAP_MS = 5 * 60_000

export const STREAMING_ID = "streaming"

export function authorKey(author: MainMessageAuthor): string {
  return author.kind === "web" ? "web" : `${author.channel}\u0000${author.handle}`
}

const near = (entries: readonly { readonly at: number }[], at: number) => {
  const last = entries.at(-1)
  return last !== undefined && at - last.at <= GROUP_GAP_MS
}

export function timelineRows(
  items: readonly MainTimelineItem[],
  dayOf: (at: number) => string,
  streaming?: StreamingReply,
  unread?: LineAnchor,
): readonly TimelineRow[] {
  const rows: TimelineRow[] = []
  let day: string | undefined
  const addBot = (entry: BotEntry) => {
    const last = rows.at(-1)
    if (last?.kind === "bot" && near(last.entries, entry.at)) {
      rows[rows.length - 1] = { ...last, entries: [...last.entries, entry] }
    } else {
      rows.push({ kind: "bot", key: entry.id, at: entry.at, entries: [entry] })
    }
  }
  for (const [index, item] of items.entries()) {
    const itemDay = dayOf(item.at)
    if (itemDay !== day) {
      day = itemDay
      rows.push({ kind: "day", key: `day:${itemDay}`, day: itemDay })
    }
    if (
      (unread?.kind === "item" && item.id === unread.id) ||
      (unread?.kind === "start" && index === 0)
    ) {
      rows.push({ kind: "unread", key: "unread:line" })
    }
    const last = rows.at(-1)
    switch (item.kind) {
      case "person":
        if (
          last?.kind === "person" &&
          authorKey(last.author) === authorKey(item.author) &&
          near(last.messages, item.at)
        ) {
          rows[rows.length - 1] = { ...last, messages: [...last.messages, item] }
        } else {
          rows.push({
            kind: "person",
            key: item.id,
            author: item.author,
            at: item.at,
            messages: [item],
          })
        }
        break
      case "reply":
      case "presented":
      case "question":
      case "approval":
      case "activity":
        addBot(item)
        break
      case "turn":
        rows.push({ kind: "turn", key: item.id, item })
        break
      case "notice":
        rows.push({ kind: "notice", key: item.id, item })
        break
      case "answer":
        rows.push({ kind: "answer", key: item.id, item })
        break
    }
  }
  if (streaming !== undefined) addBot(streaming)
  return rows
}

export type BotBlock =
  | { readonly kind: "reply"; readonly reply: MainBotReply; readonly activity?: MainTurnActivity }
  | { readonly kind: "entry"; readonly entry: BotEntry }

export function botBlocks(entries: readonly BotEntry[]): readonly BotBlock[] {
  const blocks: BotBlock[] = []
  for (const entry of entries) {
    const last = blocks.at(-1)
    if (entry.kind === "activity" && last?.kind === "reply" && last.activity === undefined) {
      blocks[blocks.length - 1] = { ...last, activity: entry }
    } else if (entry.kind === "reply") {
      blocks.push({ kind: "reply", reply: entry })
    } else {
      blocks.push({ kind: "entry", entry })
    }
  }
  return blocks
}

export function continuableTurnId(
  items: readonly MainTimelineItem[],
  running: MainRunningTurn | undefined,
): string | undefined {
  if (running !== undefined) return undefined
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index] as MainTimelineItem
    if (item.kind === "notice") continue
    return item.kind === "turn" ? item.id : undefined
  }
  return undefined
}
