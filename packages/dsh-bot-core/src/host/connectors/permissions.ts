import {
  botSubject,
  type ConnectorPermission,
  type ConnectorPermissionChange,
  type ConnectorSubject,
  type ConnectorToolPermission,
  defaultPermissionFor,
  sameSubject,
  subjectId,
  workspaceSubject,
} from "../../shared/connectors"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import { type ConnectorCatalog, serves } from "./catalog"
import {
  type PermissionRecord,
  permissionRecordKey,
  type WorkspacePermissionRecord,
} from "./domain"

export interface ConnectorPermissionsDeps {
  readonly queue: WriteQueue
  records: BotTable<PermissionRecord>
  workspacePermissions: BotTable<WorkspacePermissionRecord>
  catalog: Pick<ConnectorCatalog, "tools" | "tool">
  now(): number
}

export interface ConnectorPermissions {
  effective(
    subject: ConnectorSubject,
    connectorId: string,
    tool: string,
    connectionId?: string,
  ): ConnectorPermission | undefined
  list(
    subject: ConnectorSubject,
    accounts?: (connectorId: string) => readonly string[] | undefined,
  ): readonly ConnectorToolPermission[]
  set(subject: ConnectorSubject, change: ConnectorPermissionChange): Promise<void>
  purge(
    keep: (subject: ConnectorSubject) => boolean,
    keepAccount?: (subject: ConnectorSubject, connectionId: string) => boolean,
  ): Promise<void>
  forget(connectorId: string): Promise<void>
  subscribe(listener: (subject: ConnectorSubject) => void): () => void
}

interface StoredPermission {
  readonly key: string
  readonly subject: ConnectorSubject
  readonly connectorId: string
  readonly connectionId: string | undefined
}

export function createConnectorPermissions(deps: ConnectorPermissionsDeps): ConnectorPermissions {
  const listeners = new Set<(subject: ConnectorSubject) => void>()
  const changed = (subject: ConnectorSubject) => {
    for (const listener of [...listeners]) listener(subject)
  }
  const override = (
    subject: ConnectorSubject,
    connectorId: string,
    tool: string,
    connectionId?: string,
  ) => {
    const key = permissionRecordKey(subjectId(subject), connectorId, tool, connectionId)
    return (subject.kind === "bot" ? deps.records.get(key) : deps.workspacePermissions.get(key))
      ?.permission
  }
  const stored = (): StoredPermission[] => [
    ...[...deps.records.entries()].map(([key, record]) => ({
      key,
      subject: botSubject(record.botId),
      connectorId: record.connectorId,
      connectionId: record.connectionId,
    })),
    ...[...deps.workspacePermissions.entries()].map(([key, record]) => ({
      key,
      subject: workspaceSubject(record.workspaceId),
      connectorId: record.connectorId,
      connectionId: record.connectionId,
    })),
  ]
  const remove = async (subject: ConnectorSubject, key: string) => {
    if (subject.kind === "bot") await deps.records.delete(key)
    else await deps.workspacePermissions.delete(key)
  }

  const write = async (subject: ConnectorSubject, change: ConnectorPermissionChange) => {
    const key = permissionRecordKey(
      subjectId(subject),
      change.connectorId,
      change.tool,
      change.connectionId,
    )
    if (change.permission === null) {
      await remove(subject, key)
      return
    }
    const fields = {
      connectorId: change.connectorId,
      tool: change.tool,
      ...(change.connectionId === undefined ? {} : { connectionId: change.connectionId }),
      permission: change.permission,
      updatedAt: deps.now(),
    }
    if (subject.kind === "bot") await deps.records.put(key, { botId: subject.botId, ...fields })
    else await deps.workspacePermissions.put(key, { workspaceId: subject.workspaceId, ...fields })
  }

  return {
    effective(subject, connectorId, tool, connectionId) {
      const entry = deps.catalog.tool(connectorId, tool)
      if (entry === undefined) return undefined
      if (!serves(entry.connector, subject)) return undefined
      return (
        (connectionId === undefined
          ? undefined
          : override(subject, connectorId, tool, connectionId)) ??
        override(subject, connectorId, tool) ??
        defaultPermissionFor(entry.tool.permission, subject.kind)
      )
    },
    list(subject, accounts) {
      return deps.catalog
        .tools()
        .filter((entry) => serves(entry.connector, subject))
        .map((entry) => {
          const connectorId = entry.connector.id
          const own = override(subject, connectorId, entry.tool.name)
          const permission = defaultPermissionFor(entry.tool.permission, subject.kind)
          const effective = own ?? permission
          const connections =
            entry.connector.connections === undefined ? undefined : (accounts?.(connectorId) ?? [])
          return {
            connectorId,
            tool: entry.tool.name,
            default: permission,
            ...(own === undefined ? {} : { override: own }),
            effective,
            ...(connections === undefined
              ? {}
              : {
                  accounts: connections.map((connectionId) => {
                    const account = override(subject, connectorId, entry.tool.name, connectionId)
                    return {
                      connectionId,
                      ...(account === undefined ? {} : { override: account }),
                      effective: account ?? effective,
                    }
                  }),
                }),
          }
        })
    },
    set(subject, change) {
      return deps.queue.run(async () => {
        const entry = deps.catalog.tool(change.connectorId, change.tool)
        if (entry === undefined) {
          throw new Error(
            `no registered connector has tool "${change.tool}" of "${change.connectorId}"`,
          )
        }
        if (!serves(entry.connector, subject)) {
          throw new Error(
            subject.kind === "bot"
              ? `${entry.connector.name} cannot be used by bots`
              : `${entry.connector.name} cannot be used in Workspaces`,
          )
        }
        if (change.connectionId !== undefined && entry.connector.connections === undefined) {
          throw new Error(`${entry.name} acts as no account, so it has no permission per account`)
        }
        await write(subject, change)
        changed(subject)
      })
    },
    purge(keep, keepAccount) {
      return deps.queue.run(async () => {
        const gone: ConnectorSubject[] = []
        for (const record of stored()) {
          const connectionKept =
            record.connectionId === undefined ||
            keepAccount === undefined ||
            keepAccount(record.subject, record.connectionId)
          if (keep(record.subject) && connectionKept) continue
          await remove(record.subject, record.key)
          if (!gone.some((subject) => sameSubject(subject, record.subject))) {
            gone.push(record.subject)
          }
        }
        for (const subject of gone) changed(subject)
      })
    },
    forget(connectorId) {
      return deps.queue.run(async () => {
        const gone: ConnectorSubject[] = []
        for (const record of stored()) {
          if (record.connectorId !== connectorId) continue
          await remove(record.subject, record.key)
          if (!gone.some((subject) => sameSubject(subject, record.subject))) {
            gone.push(record.subject)
          }
        }
        for (const subject of gone) changed(subject)
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
