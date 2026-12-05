import type {
  ConnectionMethod,
  ConnectionStatus,
  ConnectorEventDelivery,
} from "../shared/connections"
import {
  type BotConnectorAccount,
  type BotConnectorChange,
  type BotConnectorView,
  type ConnectorReadiness,
  type ConnectorSettingCheck,
  type ConnectorSettingField,
  type ConnectorSettingValues,
  type ConnectorSwitchBlock,
  type ConnectorSwitchSubject,
  checkConnectorSetting,
  connectorSwitchBlock,
} from "../shared/connectors"
import type { BotEnvironmentSpec } from "../shared/environment"
import type { ConnectorShown } from "./connector-shown"
import type { PillTone } from "./ui/StatusPill"

export type SettingEdit =
  | { readonly kind: "enabled"; readonly enabled: boolean }
  | { readonly kind: "value"; readonly key: string; readonly value: string | number | boolean }

export type ConnectorEdit =
  | SettingEdit
  | { readonly kind: "events"; readonly delivery: ConnectorEventDelivery }

export interface SettingsChange {
  readonly enabled: boolean
  readonly values: ConnectorSettingValues
}

export function settingsChange(view: ConnectorShown, edit: SettingEdit): SettingsChange {
  return {
    enabled: edit.kind === "enabled" ? edit.enabled : view.enabled,
    values: edit.kind === "value" ? { ...view.values, [edit.key]: edit.value } : view.values,
  }
}

export function connectorChange(view: BotConnectorView, edit: ConnectorEdit): BotConnectorChange {
  const settings =
    edit.kind === "events"
      ? { enabled: view.enabled, values: view.values }
      : settingsChange(view, edit)
  const events = edit.kind === "events" ? edit.delivery : view.events?.delivery
  return {
    ...settings,
    ...(view.connector.events === undefined || events === undefined ? {} : { events }),
  }
}

const INTEGER = /^\s*-?\d+\s*$/

export function checkTyped(field: ConnectorSettingField, text: string): ConnectorSettingCheck {
  if (field.kind === "integer") {
    return checkConnectorSetting(field, INTEGER.test(text) ? Number(text) : Number.NaN)
  }
  return checkConnectorSetting(field, text)
}

export const typedOf = (value: string | number | boolean | undefined): string =>
  value === undefined ? "" : String(value)

export function connectorsByState<View extends ConnectorShown>(
  views: readonly View[],
): {
  readonly on: readonly View[]
  readonly off: readonly View[]
} {
  return {
    on: views.filter((view) => view.enabled),
    off: views.filter((view) => !view.enabled),
  }
}

const switchSubjectOf = (view: BotConnectorView): ConnectorSwitchSubject => ({
  id: view.connector.id,
  name: view.connector.name,
  requires: view.connector.requires,
  minimumSpec: view.connector.minimumSpec,
  enabled: view.enabled,
})

export function switchBlockOf(
  view: BotConnectorView,
  views: readonly BotConnectorView[],
  spec: BotEnvironmentSpec | undefined,
): ConnectorSwitchBlock | undefined {
  return connectorSwitchBlock(
    switchSubjectOf(view),
    views.map(switchSubjectOf),
    !view.enabled,
    spec,
  )
}

export const READINESS_TONE: Readonly<Record<ConnectorReadiness["state"], PillTone>> = {
  disabled: "idle",
  unavailable: "warning",
  preparing: "busy",
  ready: "success",
  failed: "danger",
}

export type ConnectorAccountState =
  | { readonly kind: "usable" }
  | {
      readonly kind: "status"
      readonly status: Exclude<ConnectionStatus, "active">
      readonly method: ConnectionMethod
    }
  | { readonly kind: "ungranted" }

export interface ConnectorAccountShown {
  readonly name: string
  readonly state: ConnectorAccountState
}

function accountStateOf(account: BotConnectorAccount): ConnectorAccountState {
  switch (account.status) {
    case "active":
      return account.granted ? { kind: "usable" } : { kind: "ungranted" }
    case "needs-reauth":
    case "revoked":
    case "error":
      return { kind: "status", status: account.status, method: account.method }
  }
}

export function connectorAccounts(view: ConnectorShown): readonly ConnectorAccountShown[] {
  return (view.accounts ?? []).map((account) => ({
    name: account.email ?? account.label,
    state: accountStateOf(account),
  }))
}
