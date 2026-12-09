import type { ConnectorEventDelivery } from "../../shared/connections"
import {
  type BotConnectorChange,
  botSubject,
  type ConnectorSettingValues,
  type ConnectorSubject,
  type ConnectorSwitchSubject,
  connectorSettingValuesOf,
  connectorSwitchBlock,
  connectorSwitchRefusal,
  workspaceSubject,
} from "../../shared/connectors"
import type { BotEnvironmentSpec } from "../../shared/environment"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import { type CatalogConnector, type ConnectorCatalog, serves } from "./catalog"
import { type SettingsRecord, settingsRecordKey, type WorkspaceSettingsRecord } from "./domain"

export interface ConnectorSettingsDeps {
  records: BotTable<SettingsRecord>
  workspaceSettings: BotTable<WorkspaceSettingsRecord>
  catalog: Pick<ConnectorCatalog, "get" | "list">
  queue: WriteQueue
  spec(botId: string): BotEnvironmentSpec | undefined
  now(): number
}

export interface ConnectorSettingsView {
  readonly enabled: boolean
  readonly values: ConnectorSettingValues
  readonly events?: ConnectorEventDelivery
}

export type ConnectorSettingsListener = (subject: ConnectorSubject, connectorId: string) => void

export interface ConnectorSettings {
  migrateDeliveries(): Promise<void>
  view(subject: ConnectorSubject, connector: CatalogConnector): ConnectorSettingsView
  enabled(subject: ConnectorSubject, connectorId: string): boolean
  delivery(botId: string, connectorId: string): ConnectorEventDelivery
  configure(
    subject: ConnectorSubject,
    connector: CatalogConnector,
    change: BotConnectorChange,
  ): Promise<void>
  purge(keep: (subject: ConnectorSubject) => boolean): Promise<void>
  forget(connectorId: string): Promise<void>
  subscribe(listener: ConnectorSettingsListener): () => void
}

export function createConnectorSettings(deps: ConnectorSettingsDeps): ConnectorSettings {
  const listeners = new Set<ConnectorSettingsListener>()
  const changed = (subject: ConnectorSubject, connectorId: string) => {
    for (const listener of [...listeners]) listener(subject, connectorId)
  }
  const recordOf = (botId: string, connectorId: string) =>
    deps.records.get(settingsRecordKey(botId, connectorId))
  const workspaceRecordOf = (workspaceId: string, connectorId: string) =>
    deps.workspaceSettings.get(settingsRecordKey(workspaceId, connectorId))
  const deliveryOf = (record: SettingsRecord): ConnectorEventDelivery => {
    if (record.events === undefined) {
      throw new Error(
        `the settings of connector "${record.connectorId}" of bot "${record.botId}" have no event delivery: migrateDeliveries() did not run`,
      )
    }
    return record.events
  }
  const initialDelivery = (connector: CatalogConnector): ConnectorEventDelivery =>
    connector.events?.delivery ?? "off"
  const switchOf = (botId: string, connector: CatalogConnector): ConnectorSwitchSubject => ({
    id: connector.id,
    name: connector.name,
    requires: connector.requires ?? [],
    minimumSpec: connector.minimumSpec ?? {},
    enabled: recordOf(botId, connector.id)?.enabled === true,
  })
  const admit = (botId: string, connector: CatalogConnector, enabled: boolean) => {
    const block = connectorSwitchBlock(
      switchOf(botId, connector),
      deps.catalog.list().map((entry) => switchOf(botId, entry)),
      enabled,
      deps.spec(botId),
    )
    if (block !== undefined) throw new Error(connectorSwitchRefusal(connector.name, block))
  }

  const configureBot = async (
    botId: string,
    connector: CatalogConnector,
    change: BotConnectorChange,
  ) => {
    if (!serves(connector, botSubject(botId))) {
      throw new Error(`${connector.name} cannot be used by bots`)
    }
    admit(botId, connector, change.enabled)
    const record = recordOf(botId, connector.id)
    const events =
      change.events ?? (record === undefined ? initialDelivery(connector) : deliveryOf(record))
    await deps.records.put(settingsRecordKey(botId, connector.id), {
      botId,
      connectorId: connector.id,
      enabled: change.enabled,
      values: { ...connectorSettingValuesOf(connector.settings ?? [], change.values) },
      events,
      updatedAt: deps.now(),
    })
  }

  const configureWorkspace = async (
    workspaceId: string,
    connector: CatalogConnector,
    change: BotConnectorChange,
  ) => {
    if (!serves(connector, workspaceSubject(workspaceId))) {
      throw new Error(`${connector.name} cannot be used in Workspaces`)
    }
    if (change.events !== undefined) {
      throw new Error("a Workspace gets no connector events, so its change has no events")
    }
    await deps.workspaceSettings.put(settingsRecordKey(workspaceId, connector.id), {
      workspaceId,
      connectorId: connector.id,
      enabled: change.enabled,
      values: { ...connectorSettingValuesOf(connector.settings ?? [], change.values) },
      updatedAt: deps.now(),
    })
  }

  return {
    migrateDeliveries() {
      return deps.queue.run(async () => {
        for (const [key, record] of [...deps.records.entries()]) {
          if (record.events !== undefined) continue
          await deps.records.put(key, { ...record, events: "off" })
        }
      })
    },
    view(subject, connector) {
      if (subject.kind === "workspace") {
        const record = workspaceRecordOf(subject.workspaceId, connector.id)
        return {
          enabled: record?.enabled === true && serves(connector, subject),
          values: connectorSettingValuesOf(connector.settings ?? [], record?.values ?? {}),
        }
      }
      const record = recordOf(subject.botId, connector.id)
      return {
        enabled: record?.enabled === true && serves(connector, subject),
        values: connectorSettingValuesOf(connector.settings ?? [], record?.values ?? {}),
        ...(connector.events === undefined
          ? {}
          : { events: record === undefined ? initialDelivery(connector) : deliveryOf(record) }),
      }
    },
    enabled(subject, connectorId) {
      const connector = deps.catalog.get(connectorId)
      if (connector === undefined || !serves(connector, subject)) return false
      const record =
        subject.kind === "bot"
          ? recordOf(subject.botId, connectorId)
          : workspaceRecordOf(subject.workspaceId, connectorId)
      return record?.enabled === true
    },
    delivery(botId, connectorId) {
      const record = recordOf(botId, connectorId)
      if (deps.catalog.get(connectorId)?.events === undefined || record?.enabled !== true)
        return "off"
      return deliveryOf(record)
    },
    configure(subject, connector, change) {
      return deps.queue.run(async () => {
        if (subject.kind === "bot") await configureBot(subject.botId, connector, change)
        else await configureWorkspace(subject.workspaceId, connector, change)
        changed(subject, connector.id)
      })
    },
    purge(keep) {
      return deps.queue.run(async () => {
        for (const [key, record] of [...deps.records.entries()]) {
          const subject = botSubject(record.botId)
          if (keep(subject)) continue
          await deps.records.delete(key)
          changed(subject, record.connectorId)
        }
        for (const [key, record] of [...deps.workspaceSettings.entries()]) {
          const subject = workspaceSubject(record.workspaceId)
          if (keep(subject)) continue
          await deps.workspaceSettings.delete(key)
          changed(subject, record.connectorId)
        }
      })
    },
    forget(connectorId) {
      return deps.queue.run(async () => {
        for (const [key, record] of [...deps.records.entries()]) {
          if (record.connectorId !== connectorId) continue
          await deps.records.delete(key)
          changed(botSubject(record.botId), connectorId)
        }
        for (const [key, record] of [...deps.workspaceSettings.entries()]) {
          if (record.connectorId !== connectorId) continue
          await deps.workspaceSettings.delete(key)
          changed(workspaceSubject(record.workspaceId), connectorId)
        }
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
