import type { ConnectorPermission } from "../../shared/connectors"
import type {
  McpServerChange,
  McpServerCreate,
  McpServersSnapshot,
  McpServerView,
  McpToolLoadSource,
  McpToolPermissions,
} from "../../shared/mcp-servers"
import { followStream } from "../approvals/follow"
import { createFeedHub } from "../feed-hub"
import { createStore, type Observable } from "../observable"
import type { BotMcpServersRemote, RemoteMount } from "../remote"
import type { RemoteResult } from "../types"

export type McpServersFailure =
  | { readonly kind: "mount"; readonly message: string }
  | { readonly kind: "connection"; readonly message: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "protocol"; readonly message: string }

export class McpServersError extends Error {
  override readonly name = "McpServersError"
  constructor(readonly failure: McpServersFailure) {
    super(failure.message)
  }
}

export type McpServersState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: McpServersSnapshot }
  | { readonly status: "failed"; readonly failure: McpServersFailure }

export interface McpServersOperations {
  create(draft: McpServerCreate): Promise<McpServerView>
  update(id: string, change: McpServerChange): Promise<McpServerView>
  deleteServer(id: string): Promise<McpServersSnapshot>
  discover(id: string): Promise<McpServerView>
  registerClient(id: string, origin: string): Promise<McpServerView>
  loadTools(id: string, source: McpToolLoadSource): Promise<McpServerView>
  pin(id: string, permissions: McpToolPermissions): Promise<McpServerView>
  setDefaultPermission(
    id: string,
    mcpName: string,
    permission: ConnectorPermission,
  ): Promise<McpServerView>
}

export type McpServersFeed = Observable<McpServersState> & McpServersOperations

export interface McpServersDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

interface Followed extends Observable<McpServersState> {
  dispose(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function remoteOf(mount: Promise<RemoteMount>): Promise<BotMcpServersRemote> {
  const mounted = await mount
  if (mounted.status === "failed") {
    throw new McpServersError({ kind: "mount", message: mounted.error })
  }
  return mounted.remote.botMcpServers
}

async function call<T>(
  mount: Promise<RemoteMount>,
  run: (remote: BotMcpServersRemote) => Promise<RemoteResult<T>>,
): Promise<T> {
  const remote = await remoteOf(mount)
  let result: RemoteResult<T>
  try {
    result = await run(remote)
  } catch (error) {
    throw new McpServersError({ kind: "connection", message: messageOf(error) })
  }
  if (result.ok) return result.value
  const { message } = result.error
  throw new McpServersError(
    message === undefined
      ? { kind: "protocol", message: "a refusal without a message" }
      : { kind: "refused", message },
  )
}

function follow(deps: McpServersDeps): Followed {
  const state = createStore<McpServersState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  void remoteOf(deps.mount).then(
    (remote) => {
      if (disposed) return
      stop = followStream<McpServersSnapshot>({
        generation: deps.generation,
        open: () => remote.watch(),
        item: (snapshot) => state.set({ status: "ready", snapshot }),
        lost(message) {
          if (state.getSnapshot().status === "ready" || message === undefined) return
          state.set({ status: "failed", failure: { kind: "connection", message } })
        },
      })
    },
    (error: unknown) => {
      if (disposed) return
      state.set({
        status: "failed",
        failure:
          error instanceof McpServersError
            ? error.failure
            : { kind: "connection", message: messageOf(error) },
      })
    },
  )
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    dispose() {
      disposed = true
      stop?.()
    },
  }
}

export function createMcpServersFeed(deps: McpServersDeps): McpServersFeed {
  const hub = createFeedHub<McpServersState, Followed, McpServersOperations>({
    name: "MCP servers",
    idle: { status: "loading" },
    open: () => follow(deps),
    extend: () => ({
      create: (draft) => call(deps.mount, (remote) => remote.create(draft)),
      update: (id, change) => call(deps.mount, (remote) => remote.update(id, change)),
      deleteServer: (id) => call(deps.mount, (remote) => remote.deleteServer(id)),
      discover: (id) => call(deps.mount, (remote) => remote.discover(id)),
      registerClient: (id, origin) =>
        call(deps.mount, (remote) => remote.registerClient(id, origin)),
      loadTools: (id, source) => call(deps.mount, (remote) => remote.loadTools(id, source)),
      pin: (id, permissions) => call(deps.mount, (remote) => remote.pin(id, permissions)),
      setDefaultPermission: (id, mcpName, permission) =>
        call(deps.mount, (remote) => remote.setDefaultPermission(id, mcpName, permission)),
    }),
  })
  return hub.feed("all")
}
