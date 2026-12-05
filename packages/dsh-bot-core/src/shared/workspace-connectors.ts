import type {
  BotConnectorAccount,
  ConnectorDescriptor,
  ConnectorPermissionChange,
  ConnectorSettingValues,
  ConnectorToolPermission,
} from "./connectors"

export interface WorkspaceConnectorView {
  readonly connector: ConnectorDescriptor
  readonly enabled: boolean
  readonly values: ConnectorSettingValues
  readonly permissions: readonly ConnectorToolPermission[]
  readonly accounts: readonly BotConnectorAccount[]
  readonly problem?: string
}

export interface WorkspaceConnectorsSnapshot {
  readonly workspaceId: string
  readonly title: string
  readonly path: string
  readonly connectors: readonly WorkspaceConnectorView[]
}

export interface WorkspaceConnectorToolsSnapshot {
  readonly tools: readonly string[]
}

export interface WorkspaceConnectorChange {
  readonly enabled: boolean
  readonly values: ConnectorSettingValues
}

export interface WorkspaceConnectorsApi {
  watch(workspaceId: string, signal?: AbortSignal): AsyncIterable<WorkspaceConnectorsSnapshot>
  watchTools(signal?: AbortSignal): AsyncIterable<WorkspaceConnectorToolsSnapshot>
  configure(
    workspaceId: string,
    connectorId: string,
    change: WorkspaceConnectorChange,
  ): Promise<WorkspaceConnectorView>
  setPermission(
    workspaceId: string,
    change: ConnectorPermissionChange,
  ): Promise<WorkspaceConnectorView>
  setGrant(
    workspaceId: string,
    connectionId: string,
    granted: boolean,
  ): Promise<WorkspaceConnectorsSnapshot>
}
