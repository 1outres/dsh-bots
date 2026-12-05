import type { ConnectorPermissionChange } from "../../shared/connectors"
import type {
  WorkspaceConnectorChange,
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorView,
} from "../../shared/workspace-connectors"
import { followStream } from "../approvals/follow"
import { ConnectorsError, type ConnectorsFailure } from "../connectors-model"
import { createFeedHub } from "../feed-hub"
import { createStore, type Observable } from "../observable"
import type { RemoteMount, WorkspaceConnectorsRemote } from "../remote"
import type { RemoteResult } from "../types"

export type WorkspaceConnectorsState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: WorkspaceConnectorsSnapshot }
  | { readonly status: "failed"; readonly failure: ConnectorsFailure }

export interface WorkspaceConnectorsOperations {
  configure(connectorId: string, change: WorkspaceConnectorChange): Promise<WorkspaceConnectorView>
  setPermission(change: ConnectorPermissionChange): Promise<WorkspaceConnectorView>
  setGrant(connectionId: string, granted: boolean): Promise<WorkspaceConnectorsSnapshot>
}

export interface WorkspaceConnectorsModel
  extends Observable<WorkspaceConnectorsState>,
    WorkspaceConnectorsOperations {
  dispose(): void
}

export type WorkspaceConnectorsFeed = Observable<WorkspaceConnectorsState> &
  WorkspaceConnectorsOperations

export interface WorkspaceConnectorsHub {
  feed(workspaceId: string): WorkspaceConnectorsFeed
}

export interface WorkspaceConnectorsModelDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function remoteOf(mount: Promise<RemoteMount>): Promise<WorkspaceConnectorsRemote> {
  const mounted = await mount
  if (mounted.status === "failed") {
    throw new ConnectorsError({ kind: "mount", message: mounted.error })
  }
  return mounted.remote.workspaceConnectors
}

const failureOf = (error: unknown): ConnectorsFailure =>
  error instanceof ConnectorsError
    ? error.failure
    : { kind: "connection", message: messageOf(error) }

export function createWorkspaceConnectorsModel(
  deps: WorkspaceConnectorsModelDeps,
  workspaceId: string,
): WorkspaceConnectorsModel {
  const state = createStore<WorkspaceConnectorsState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined

  void remoteOf(deps.mount).then(
    (remote) => {
      if (disposed) return
      stop = followStream<WorkspaceConnectorsSnapshot>({
        generation: deps.generation,
        open: () => remote.watch(workspaceId),
        item: (snapshot) => state.set({ status: "ready", snapshot }),
        lost(message) {
          if (state.getSnapshot().status === "ready" || message === undefined) return
          state.set({ status: "failed", failure: { kind: "connection", message } })
        },
      })
    },
    (error: unknown) => {
      if (!disposed) state.set({ status: "failed", failure: failureOf(error) })
    },
  )

  const call = async <T>(
    run: (remote: WorkspaceConnectorsRemote) => Promise<RemoteResult<T>>,
  ): Promise<T> => {
    const remote = await remoteOf(deps.mount)
    let result: RemoteResult<T>
    try {
      result = await run(remote)
    } catch (error) {
      throw new ConnectorsError({ kind: "connection", message: messageOf(error) })
    }
    if (result.ok) return result.value
    const { message } = result.error
    throw new ConnectorsError(
      message === undefined
        ? { kind: "protocol", message: "a refusal without a message" }
        : { kind: "refused", message },
    )
  }

  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    configure: (connectorId, change) =>
      call((remote) => remote.configure(workspaceId, connectorId, change)),
    setPermission: (change) => call((remote) => remote.setPermission(workspaceId, change)),
    setGrant: (connectionId, granted) =>
      call((remote) => remote.setGrant(workspaceId, connectionId, granted)),
    dispose() {
      disposed = true
      stop?.()
    },
  }
}

export function createWorkspaceConnectorsHub(
  open: (workspaceId: string) => WorkspaceConnectorsModel,
): WorkspaceConnectorsHub {
  return createFeedHub<
    WorkspaceConnectorsState,
    WorkspaceConnectorsModel,
    WorkspaceConnectorsOperations
  >({
    name: "Workspace connectors",
    idle: { status: "loading" },
    open,
    extend: (followed) => ({
      configure: async (connectorId, change) => followed().configure(connectorId, change),
      setPermission: async (change) => followed().setPermission(change),
      setGrant: async (connectionId, granted) => followed().setGrant(connectionId, granted),
    }),
  })
}
