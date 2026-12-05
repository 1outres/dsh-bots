import type { WorkspaceConnectorToolsSnapshot } from "../../shared/workspace-connectors"
import { followStream } from "../approvals/follow"
import { createStore, type Observable } from "../observable"
import type { RemoteMount } from "../remote"

export type WorkspaceConnectorToolsState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly tools: ReadonlySet<string> }

export interface WorkspaceConnectorTools extends Observable<WorkspaceConnectorToolsState> {
  dispose(): void
}

export function watchWorkspaceConnectorTools(
  mount: Promise<RemoteMount>,
  generation: Observable<object | undefined>,
): WorkspaceConnectorTools {
  const state = createStore<WorkspaceConnectorToolsState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  void mount.then((mounted) => {
    if (disposed || mounted.status === "failed") return
    const remote = mounted.remote.workspaceConnectors
    stop = followStream<WorkspaceConnectorToolsSnapshot>({
      generation,
      open: () => remote.watchTools(),
      item: (snapshot) => state.set({ status: "ready", tools: new Set(snapshot.tools) }),
      lost: () => {},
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
