import type { ConnectionStatus, ConnectorConnectionInfo } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import {
  type ClientRecord,
  type ConnectionRecord,
  currentConnectionRecord,
  type GrantRecord,
  grantRecordKey,
  isFirstVersion,
  type RemovalRecord,
  type StoredConnectionRecord,
} from "./domain"
import { type AccountIdentity, recordIdentity, sameIdentity } from "./identity"

export function connectionInfo(record: ConnectionRecord): ConnectorConnectionInfo {
  const { authority, ...info } = record
  return { ...info, method: authority.kind }
}

export interface ConnectionStoreDeps {
  readonly queue: WriteQueue
  connections: BotTable<StoredConnectionRecord>
  grants: BotTable<GrantRecord>
  clients: BotTable<ClientRecord>
  pendingRemovals: BotTable<RemovalRecord>
  now(): number
}

export interface ConnectionStore {
  get(connectionId: string): ConnectionRecord | undefined
  list(): readonly ConnectionRecord[]
  byAccount(identity: AccountIdentity): ConnectionRecord | undefined
  put(record: ConnectionRecord): Promise<void>
  setStatus(
    connectionId: string,
    status: ConnectionStatus,
    reason?: ConnectorText,
    opened?: OpenedRecord,
  ): Promise<void>
  rename(connectionId: string, label: string): Promise<ConnectionRecord>
  remove(connectionId: string): Promise<void>
  assigned(botId: string): readonly ConnectionRecord[]
  isAssigned(botId: string, connectionId: string): boolean
  botsOf(connectionId: string): readonly string[]
  assign(botId: string, connectionId: string, assigned: boolean): Promise<void>
  purgeBots(keep: (botId: string) => boolean): Promise<void>
  clientId(provider: string): string | undefined
  setClientId(provider: string, clientId: string | undefined): Promise<void>
  removals(): readonly RemovalRecord[]
  putRemoval(record: RemovalRecord): Promise<void>
  dropRemoval(connectionId: string): Promise<void>
  subscribe(listener: () => void): () => void
}

export interface OpenedRecord {
  readonly authorizedAt: number
}

const sameReason = (a: ConnectorText | undefined, b: ConnectorText | undefined) =>
  a?.en === b?.en && a?.ja === b?.ja

export async function openConnectionStore(deps: ConnectionStoreDeps): Promise<ConnectionStore> {
  for (const [key, record] of [...deps.connections.entries()]) {
    if (isFirstVersion(record)) await deps.connections.put(key, currentConnectionRecord(record))
  }
  return createConnectionStore(deps)
}

export function createConnectionStore(deps: ConnectionStoreDeps): ConnectionStore {
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const write = async (work: () => Promise<unknown>) => {
    await deps.queue.run(work)
    changed()
  }
  const read = (connectionId: string) => {
    const stored = deps.connections.get(connectionId)
    return stored === undefined ? undefined : currentConnectionRecord(stored)
  }
  const all = () =>
    [...deps.connections.entries()]
      .map(([, record]) => currentConnectionRecord(record))
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const grants = () => [...deps.grants.entries()].map(([, record]) => record)
  const require = (connectionId: string) => {
    const record = read(connectionId)
    if (record === undefined) throw new Error(`no connection "${connectionId}"`)
    return record
  }

  return {
    get: read,
    list: all,
    byAccount: (identity) => all().find((record) => sameIdentity(recordIdentity(record), identity)),
    put: (record) => write(() => deps.connections.put(record.id, record)),
    setStatus(connectionId, status, reason, opened) {
      return write(async () => {
        const record = read(connectionId)
        if (record === undefined) return
        if (opened !== undefined && record.authorizedAt !== opened.authorizedAt) return
        if (record.status === status && sameReason(record.statusReason, reason)) return
        const { statusReason: _, ...rest } = record
        await deps.connections.put(connectionId, {
          ...rest,
          status,
          ...(reason === undefined ? {} : { statusReason: reason }),
        })
      })
    },
    async rename(connectionId, label) {
      let renamed: ConnectionRecord | undefined
      await write(async () => {
        renamed = { ...require(connectionId), label }
        await deps.connections.put(connectionId, renamed)
      })
      return renamed ?? require(connectionId)
    },
    remove(connectionId) {
      return write(async () => {
        for (const grant of grants()) {
          if (grant.connectionId === connectionId) {
            await deps.grants.delete(grantRecordKey(grant.botId, connectionId))
          }
        }
        await deps.connections.delete(connectionId)
      })
    },
    assigned(botId) {
      const ids = new Set(
        grants()
          .filter((grant) => grant.botId === botId)
          .map((grant) => grant.connectionId),
      )
      return all().filter((record) => ids.has(record.id))
    },
    isAssigned: (botId, connectionId) =>
      deps.grants.get(grantRecordKey(botId, connectionId)) !== undefined,
    botsOf: (connectionId) =>
      grants()
        .filter((grant) => grant.connectionId === connectionId)
        .map((grant) => grant.botId),
    assign(botId, connectionId, assigned) {
      return write(async () => {
        require(connectionId)
        const key = grantRecordKey(botId, connectionId)
        if (assigned) {
          if (deps.grants.get(key) !== undefined) return
          await deps.grants.put(key, { botId, connectionId, assignedAt: deps.now() })
        } else {
          await deps.grants.delete(key)
        }
      })
    },
    purgeBots(keep) {
      return write(async () => {
        for (const grant of grants()) {
          if (!keep(grant.botId))
            await deps.grants.delete(grantRecordKey(grant.botId, grant.connectionId))
        }
      })
    },
    clientId: (provider) => deps.clients.get(provider)?.clientId,
    setClientId(provider, clientId) {
      return write(async () => {
        if (clientId === undefined) await deps.clients.delete(provider)
        else await deps.clients.put(provider, { provider, clientId, updatedAt: deps.now() })
      })
    },
    removals: () =>
      [...deps.pendingRemovals.entries()]
        .map(([, record]) => record)
        .sort((a, b) => a.since - b.since),
    putRemoval: (record) => write(() => deps.pendingRemovals.put(record.connectionId, record)),
    dropRemoval: (connectionId) => write(() => deps.pendingRemovals.delete(connectionId)),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
