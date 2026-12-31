import type { BotReadingSnapshot, BotReadingView } from "../../shared/reading"

export type ReadingState =
  | { readonly status: "loading" }
  | { readonly status: "failed" }
  | { readonly status: "ready"; readonly snapshot: BotReadingSnapshot }

export function readingView(state: ReadingState, botId: string): BotReadingView {
  if (state.status === "failed") return { state: "failed" }
  if (state.status === "loading") return { state: "loading" }
  return state.snapshot.bots[botId] ?? { state: "loading" }
}

export function viewsOf(state: ReadingState): Readonly<Record<string, BotReadingView>> {
  return state.status === "ready" ? state.snapshot.bots : {}
}
