import type { BotMigrationView } from "../../shared/migration"
import { followStream } from "../approvals/follow"
import { createStore, type Observable } from "../observable"
import type { RemoteMount } from "../remote"

export type MigrationState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: BotMigrationView }
  | { readonly status: "failed"; readonly message: string }

export interface MigrationClient extends Observable<MigrationState> {
  dispose(): void
}

export interface MigrationClientDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
  readonly origin: string
}

const NONE: MigrationState = { status: "loading" }

export function createMigrationClient(deps: MigrationClientDeps): MigrationClient {
  const state = createStore<MigrationState>(NONE)
  let disposed = false
  let stop: (() => void) | undefined
  void deps.mount.then((mounted) => {
    if (disposed) return
    if (mounted.status === "failed") {
      state.set({ status: "failed", message: mounted.error })
      return
    }
    const remote = mounted.remote.botMigration
    stop = followStream({
      generation: deps.generation,
      open: () => remote.watch(deps.origin),
      item: (view) => state.set({ status: "ready", view }),
      lost(message) {
        if (state.getSnapshot().status === "ready") return
        state.set({ status: "failed", message: message ?? "the migration status is unavailable" })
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
