import type { BotConnectionOpener } from "../../connector-contract"
import type { OpenConnection } from "./access"
import type { ConnectionStore } from "./store"

export const CONNECTION_OPEN_TIMEOUT_MS = 30_000

export interface ConnectionOpenerDeps {
  readonly store: Pick<ConnectionStore, "get">
  readonly open: OpenConnection
  deadline(ms: number): AbortSignal
}

export function createConnectionOpener(deps: ConnectionOpenerDeps): BotConnectionOpener {
  return async (connectionId) => {
    const record = deps.store.get(connectionId)
    if (record === undefined) throw new Error("no such account")
    const opened = await deps.open(record, deps.deadline(CONNECTION_OPEN_TIMEOUT_MS))
    return {
      provider: record.provider,
      connection: opened.connection,
      release: opened.release,
    }
  }
}
