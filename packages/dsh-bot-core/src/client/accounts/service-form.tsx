import type { Translate } from "../types"
import { Button, Row, Switch } from "../ui"

export interface ServiceRow {
  readonly connectorId: string
  readonly name: string
  readonly held?: boolean
}

export function ServiceRows(props: {
  readonly t: Translate
  readonly services: readonly ServiceRow[]
  readonly selected: readonly string[]
  readonly busy: boolean
  onToggle(connectorId: string, granted: boolean): void
}) {
  const { t, selected, busy } = props
  return (
    <>
      {props.services.map((service) => (
        <Row
          key={service.connectorId}
          label={service.name}
          meta={service.held === true ? t("connections.again.kept") : undefined}
          trailing={
            <Switch
              checked={service.held === true || selected.includes(service.connectorId)}
              label={t("connections.connect.grant", { service: service.name })}
              disabled={busy || service.held === true}
              onChange={(granted) => props.onToggle(service.connectorId, granted)}
              marks={{ "data-dshb-connect-service": service.connectorId }}
            />
          }
        />
      ))}
    </>
  )
}

export function ConnectActions(props: {
  readonly t: Translate
  readonly label: string
  readonly busy: boolean
  readonly blocked: boolean
  onCancel(): void
  onStart(): void
}) {
  const { t, busy } = props
  return (
    <div className="dshb-ui-row dshb-connect-actions" data-kind="plain">
      <Button variant="secondary" disabled={busy} onClick={props.onCancel}>
        {t("form.cancel")}
      </Button>
      <Button
        variant="primary"
        disabled={busy || props.blocked}
        onClick={props.onStart}
        marks={{ "data-dshb-connect": "" }}
      >
        {busy ? t("connections.connect.starting") : props.label}
      </Button>
    </div>
  )
}
