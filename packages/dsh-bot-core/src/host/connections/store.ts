import type {
  ConnectionStatus,
  ConnectorConnectionInfo,
  OAuthClientAuthMethod,
} from "../../shared/connections"
import {
  botSubject,
  type ConnectorSubject,
  type ConnectorText,
  subjectId,
  workspaceSubject,
} from "../../shared/connectors"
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
  type WorkspaceConnectionGrantRecord,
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
  workspaceConnectionGrants: BotTable<WorkspaceConnectionGrantRecord>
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
  assigned(subject: ConnectorSubject): readonly ConnectionRecord[]
  isAssigned(subject: ConnectorSubject, connectionId: string): boolean
  botsOf(connectionId: string): readonly string[]
  assign(subject: ConnectorSubject, connectionId: string, assigned: boolean): Promise<void>
  purgeGrants(keep: (subject: ConnectorSubject) => boolean): Promise<void>
  client(provider: string): ClientRecord | undefined
  setClient(provider: string, client: ClientEntry | undefined): Promise<void>
  removals(): readonly RemovalRecord[]
  putRemoval(record: RemovalRecord): Promise<void>
  dropRemoval(connectionId: string): Promise<void>
  subscribe(listener: () => void): () => void
}

export interface OpenedRecord {
  readonly authorizedAt: number
}

export interface ClientEntry {
  readonly clientId: string
  readonly authMethod?: OAuthClientAuthMethod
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
  let cachedAll: readonly ConnectionRecord[] | undefined
  const assignedCache = new Map<string, readonly ConnectionRecord[]>()
  const changed = () => {
    cachedAll = undefined
    assignedCache.clear()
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
  const all = (): readonly ConnectionRecord[] => {
    if (cachedAll === undefined) {
      cachedAll = [...deps.connections.entries()]
        .map(([, record]) => currentConnectionRecord(record))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    }
    return cachedAll
  }
  const grants = () => [...deps.grants.entries()].map(([, record]) => record)
  const workspaceGrants = () =>
    [...deps.workspaceConnectionGrants.entries()].map(([, record]) => record)
  const subjectGrants = (): { subject: ConnectorSubject; connectionId: string }[] => [
    ...grants().map((grant) => ({
      subject: botSubject(grant.botId),
      connectionId: grant.connectionId,
    })),
    ...workspaceGrants().map((grant) => ({
      subject: workspaceSubject(grant.workspaceId),
      connectionId: grant.connectionId,
    })),
  ]
  const grantOf = (subject: ConnectorSubject, connectionId: string) => {
    const key = grantRecordKey(subjectId(subject), connectionId)
    return subject.kind === "bot" ? deps.grants.get(key) : deps.workspaceConnectionGrants.get(key)
  }
  const subjectKey = (subject: ConnectorSubject) => `${subject.kind}:${subjectId(subject)}`
  const assigned = (subject: ConnectorSubject): readonly ConnectionRecord[] => {
    const key = subjectKey(subject)
    const cached = assignedCache.get(key)
    if (cached !== undefined) return cached
    const records = all().filter((record) => grantOf(subject, record.id) !== undefined)
    assignedCache.set(key, records)
    return records
  }
  const dropGrant = (subject: ConnectorSubject, connectionId: string) => {
    const key = grantRecordKey(subjectId(subject), connectionId)
    return subject.kind === "bot"
      ? deps.grants.delete(key)
      : deps.workspaceConnectionGrants.delete(key)
  }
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
        for (const grant of subjectGrants()) {
          if (grant.connectionId === connectionId) await dropGrant(grant.subject, connectionId)
        }
        await deps.connections.delete(connectionId)
      })
    },
    assigned,
    isAssigned: (subject, connectionId) => grantOf(subject, connectionId) !== undefined,
    botsOf: (connectionId) =>
      grants()
        .filter((grant) => grant.connectionId === connectionId)
        .map((grant) => grant.botId),
    assign(subject, connectionId, assigned) {
      return write(async () => {
        require(connectionId)
        if (!assigned) {
          await dropGrant(subject, connectionId)
          return
        }
        if (grantOf(subject, connectionId) !== undefined) return
        const key = grantRecordKey(subjectId(subject), connectionId)
        const assignedAt = deps.now()
        if (subject.kind === "bot") {
          await deps.grants.put(key, { botId: subject.botId, connectionId, assignedAt })
        } else {
          await deps.workspaceConnectionGrants.put(key, {
            workspaceId: subject.workspaceId,
            connectionId,
            assignedAt,
          })
        }
      })
    },
    purgeGrants(keep) {
      return write(async () => {
        for (const grant of subjectGrants()) {
          if (!keep(grant.subject)) await dropGrant(grant.subject, grant.connectionId)
        }
      })
    },
    client: (provider) => deps.clients.get(provider),
    setClient(provider, client) {
      return write(async () => {
        if (client === undefined) await deps.clients.delete(provider)
        else {
          await deps.clients.put(provider, {
            provider,
            clientId: client.clientId,
            ...(client.authMethod === undefined ? {} : { authMethod: client.authMethod }),
            updatedAt: deps.now(),
          })
        }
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
