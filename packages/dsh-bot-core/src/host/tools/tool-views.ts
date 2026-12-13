import type { BotToolView, ToolViewAgent } from "../../internal"

export interface ToolViewKeeper {
  attach(botId: string, token: string, view: BotToolView): () => void
  viewOf(agent: ToolViewAgent): BotToolView | undefined
  subscribe(listener: () => void): () => void
}

export function createToolViewKeeper(): ToolViewKeeper {
  const views = new Set<BotToolView>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  return {
    attach(_botId, _token, view) {
      views.add(view)
      notify()
      return () => {
        if (views.delete(view)) notify()
      }
    },
    viewOf(agent) {
      for (const view of views) {
        if (view.owns(agent)) return view
      }
      return undefined
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
