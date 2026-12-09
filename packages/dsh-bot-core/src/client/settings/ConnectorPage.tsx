import type { ReactNode } from "react"
import type { ConnectorSubjectKind, ConnectorText } from "../../shared/connectors"
import type { SettingEdit } from "../connector-form"
import type { ConnectorShown } from "../connector-shown"
import type { Translate } from "../types"
import { Group, PageTitle, Switch } from "../ui"
import { ConnectorTools, type PermissionChanges } from "./ConnectorTools"
import type { ConnectorSaves } from "./connector-saves"
import { SettingRow } from "./SettingRow"
import type { SettingsSectionProps } from "./sections"

export interface ConnectorPageProps {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly subject: ConnectorSubjectKind
  readonly view: ConnectorShown
  readonly saves: ConnectorSaves<SettingEdit>
  readonly state: ReactNode
  readonly switchDisabled: boolean
  readonly notes: ReactNode
  readonly access: ReactNode
  readonly settingsRows: ReactNode
  readonly extra: ReactNode
  readonly permissions: PermissionChanges
  readonly confirm: SettingsSectionProps["confirm"]
}

export function ConnectorPage(props: ConnectorPageProps) {
  const { t, text, view, saves } = props
  const { connector } = view
  return (
    <div className="dshb-settings-groups" data-dshb-connector-detail={connector.id}>
      <PageTitle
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
      >
        <span title={connector.description === undefined ? undefined : text(connector.description)}>
          {connector.name}
        </span>
      </PageTitle>
      {saves.error !== null && (
        <p className="dshb-ui-error" role="alert">
          {saves.error}
        </p>
      )}
      {props.notes}
      {props.access}
      {(connector.settings.length > 0 || props.settingsRows !== null) && (
        <Group
          title={t("connectors.group.settings")}
          marks={{ "data-dshb-connector-settings": "" }}
        >
          {connector.settings.map((field) => (
            <SettingRow
              key={field.key}
              t={t}
              text={text}
              field={field}
              value={view.values[field.key]}
              saves={saves}
            />
          ))}
          {props.settingsRows}
        </Group>
      )}
      {props.extra}
      <ConnectorTools
        t={t}
        subject={props.subject}
        view={view}
        feed={props.permissions}
        confirm={props.confirm}
      />
    </div>
  )
}
