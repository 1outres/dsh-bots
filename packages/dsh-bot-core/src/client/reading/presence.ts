import type { BotReadingView } from "../../shared/reading"
import { createStore, type Observable } from "../observable"
import { type Attention, attended } from "./attention"

export function hiddenBots(
  following: Readonly<Record<string, boolean>>,
  attention: Attention,
  views: Readonly<Record<string, BotReadingView>>,
): ReadonlySet<string> {
  if (!attended(attention)) return new Set()
  return new Set(
    Object.entries(following).flatMap(([botId, value]) => {
      if (!value) return []
      const view = views[botId]
      if (view?.state === "ready" && view.manual) return []
      return [botId]
    }),
  )
}

export interface PresenceStore {
  readonly following: Observable<Readonly<Record<string, boolean>>>
  report(botId: string, following: boolean): void
}

export function createPresenceStore(): PresenceStore {
  const state = createStore<Readonly<Record<string, boolean>>>({})
  return {
    following: state,
    report(botId, following) {
      state.update((current) => {
        if ((current[botId] === true) === following) return current
        if (!following) {
          const { [botId]: _removed, ...rest } = current
          return rest
        }
        return { ...current, [botId]: true }
      })
    },
  }
}
