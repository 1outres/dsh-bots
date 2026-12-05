import type {
  BotConnectorAccount,
  ConnectorDescriptor,
  ConnectorSettingValues,
  ConnectorToolPermission,
} from "../shared/connectors"

export interface ConnectorShown {
  readonly connector: ConnectorDescriptor
  readonly enabled: boolean
  readonly values: ConnectorSettingValues
  readonly permissions: readonly ConnectorToolPermission[]
  readonly accounts?: readonly BotConnectorAccount[]
}
