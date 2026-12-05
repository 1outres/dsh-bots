import type { ReactNode } from "react"
import { statusLabelOf } from "../accounts/status-label"
import { type ConnectorAccountShown, connectorAccounts, type SettingEdit } from "../connector-form"
import type { ConnectorShown } from "../connector-shown"
import type { Translate } from "../types"
import { NavRow, Switch } from "../ui"
import type { RowTone } from "../ui/Row"
import type { ConnectorSaves } from "./connector-saves"

export interface ConnectorRowNote {
  readonly text: ReactNode
  readonly tone?: RowTone
}

export interface ConnectorRowProps {
  readonly t: Translate
  readonly view: ConnectorShown
  readonly saves: ConnectorSaves<SettingEdit>
  readonly note: ConnectorRowNote | undefined
  readonly state: ReactNode
  readonly switchDisabled: boolean
  onOpen(): void
}

function accountText(t: Translate, account: ConnectorAccountShown): string {
  const { state } = account
  switch (state.kind) {
    case "usable":
      return account.name
    case "status":
      return t("connectors.accounts.state", {
        account: account.name,
        state: t(statusLabelOf(state.status, state.method)),
      })
    case "ungranted":
      return t("connectors.accounts.state", {
        account: account.name,
        state: t("connectors.accounts.ungranted"),
      })
  }
}

function accountsMeta(t: Translate, view: ConnectorShown): string | undefined {
  if (view.connector.connections === undefined) return undefined
  const accounts = connectorAccounts(view)
  return accounts.length === 0
    ? t("connectors.accounts.none")
    : accounts.map((account) => accountText(t, account)).join(", ")
}

function metaOf(props: ConnectorRowProps): ConnectorRowNote | undefined {
  if (props.saves.error !== null) return { text: props.saves.error, tone: "danger" }
  if (props.note !== undefined) return props.note
  const text = accountsMeta(props.t, props.view)
  return text === undefined ? undefined : { text }
}

export function ConnectorRow(props: ConnectorRowProps) {
  const { t, view, saves } = props
  const { connector } = view
  const meta = metaOf(props)
  return (
    <NavRow
      label={connector.name}
      meta={meta?.text}
      metaTone={meta?.tone}
      onOpen={props.onOpen}
      marks={{ "data-dshb-connector": connector.id }}
      trailing={
        <>
          {props.state}
          <Switch
            checked={view.enabled}
            label={t("connectors.enabled", { connector: connector.name })}
            disabled={props.switchDisabled}
            onChange={(enabled) => saves.pick({ kind: "enabled", enabled })}
            marks={{ "data-dshb-connector-enabled": "" }}
          />
        </>
      }
    />
  )
}
