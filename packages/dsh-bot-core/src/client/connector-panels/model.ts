import type { BotConnectorPanelsSnapshot } from "../../shared/panels"
import { followStream } from "../approvals/follow"
import { createFeedHub } from "../feed-hub"
import { createStore, type Observable } from "../observable"
import type { RemoteMount } from "../remote"

export type ConnectorPanelsState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready"
      readonly snapshot: BotConnectorPanelsSnapshot
      readonly reconnecting: boolean
    }
  | { readonly status: "failed"; readonly message: string }

export interface ConnectorPanelsModel extends Observable<ConnectorPanelsState> {
  dispose(): void
}

export interface ConnectorPanelsDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

export function createConnectorPanelsModel(
  deps: ConnectorPanelsDeps,
  botId: string,
): ConnectorPanelsModel {
  const state = createStore<ConnectorPanelsState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  void deps.mount.then((mounted) => {
    if (disposed) return
    if (mounted.status === "failed") {
      state.set({ status: "failed", message: mounted.error })
      return
    }
    const remote = mounted.remote.botConnectorStreams
    stop = followStream({
      generation: deps.generation,
      open: () => remote.watch(botId),
      item: (snapshot: BotConnectorPanelsSnapshot) =>
        state.set({ status: "ready", snapshot, reconnecting: false }),
      lost(message) {
        const current = state.getSnapshot()
        if (current.status === "ready") state.set({ ...current, reconnecting: true })
        else if (message !== undefined) state.set({ status: "failed", message })
      },
    })
  })
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    dispose() {
      disposed = true
      stop?.()
    },
  }
}

export type ConnectorPanelsFeed = Observable<ConnectorPanelsState>

export interface ConnectorPanelsHub {
  feed(botId: string): ConnectorPanelsFeed
}

export function createConnectorPanelsHub(
  open: (botId: string) => ConnectorPanelsModel,
): ConnectorPanelsHub {
  return createFeedHub<ConnectorPanelsState, ConnectorPanelsModel, Record<never, never>>({
    name: "connector panels",
    idle: { status: "loading" },
    open,
    extend: () => ({}),
  })
}
