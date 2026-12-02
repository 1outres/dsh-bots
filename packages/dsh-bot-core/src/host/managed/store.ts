import type { BotManagedSession } from "../../shared/managed-sessions"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { ManagedSessionRecord, RelayRecord } from "./domain"

export interface ManagedStoreDeps {
  readonly queue: WriteQueue
  readonly managedSessions: BotTable<ManagedSessionRecord>
  readonly relays: BotTable<RelayRecord>
}

export interface ManagedStore {
  list(botId?: string): BotManagedSession[]
  get(sessionId: string): BotManagedSession | undefined
  put(sessionId: string, record: ManagedSessionRecord): Promise<BotManagedSession>
  delete(sessionId: string): Promise<boolean>
  purge(keep: (botId: string) => boolean): Promise<void>
  relay(requestId: string): RelayRecord | undefined
  putRelay(requestId: string, record: RelayRecord): Promise<void>
  deleteRelay(requestId: string): Promise<void>
  subscribe(listener: () => void): () => void
}

const viewOf = (sessionId: string, record: ManagedSessionRecord): BotManagedSession => ({
  ...record,
  sessionId,
})

export function createManagedStore(deps: ManagedStoreDeps): ManagedStore {
  const listeners = new Set<() => void>()
  const publish = () => {
    for (const listener of [...listeners]) listener()
  }

  const relaysWhere = (matches: (record: RelayRecord) => boolean) =>
    [...deps.relays.entries()]
      .filter(([, record]) => matches(record))
      .map(([requestId]) => requestId)

  const deleteRelays = async (requestIds: readonly string[]) => {
    for (const requestId of requestIds) await deps.relays.delete(requestId)
  }

  return {
    list: (botId) =>
      [...deps.managedSessions.entries()]
        .map(([sessionId, record]) => viewOf(sessionId, record))
        .filter((session) => botId === undefined || session.botId === botId)
        .sort((a, b) => a.since - b.since || a.sessionId.localeCompare(b.sessionId)),
    get(sessionId) {
      const record = deps.managedSessions.get(sessionId)
      return record === undefined ? undefined : viewOf(sessionId, record)
    },
    put: (sessionId, record) =>
      deps.queue.run(async () => {
        await deps.managedSessions.put(sessionId, record)
        publish()
        return viewOf(sessionId, record)
      }),
    delete: (sessionId) =>
      deps.queue.run(async () => {
        if (deps.managedSessions.get(sessionId) === undefined) return false
        await deleteRelays(relaysWhere((relay) => relay.sessionId === sessionId))
        await deps.managedSessions.delete(sessionId)
        publish()
        return true
      }),
    purge: (keep) =>
      deps.queue.run(async () => {
        let changed = false
        await deleteRelays(relaysWhere((relay) => !keep(relay.botId)))
        for (const [sessionId, record] of [...deps.managedSessions.entries()]) {
          if (keep(record.botId)) continue
          await deps.managedSessions.delete(sessionId)
          changed = true
        }
        if (changed) publish()
      }),
    relay: (requestId) => deps.relays.get(requestId),
    putRelay: (requestId, record) =>
      deps.queue.run(async () => {
        await deps.relays.put(requestId, record)
      }),
    deleteRelay: (requestId) =>
      deps.queue.run(async () => {
        if (deps.relays.get(requestId) === undefined) return
        await deps.relays.delete(requestId)
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
