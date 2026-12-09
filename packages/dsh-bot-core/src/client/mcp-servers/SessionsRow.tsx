import type { ConnectorSessions } from "../../shared/connectors"
import type { Translate } from "../types"
import { Row, Select } from "../ui"
import { SESSIONS_MEANING, sessionsChoices } from "./view"

export function SessionsRow(props: {
  readonly t: Translate
  readonly value: ConnectorSessions
  readonly disabled?: boolean
  onChange(sessions: ConnectorSessions): void
}) {
  const { t, value } = props
  return (
    <Row
      label={t("mcp.field.sessions")}
      meta={t(SESSIONS_MEANING[value])}
      trailing={
        <Select
          label={t("mcp.field.sessions")}
          value={value}
          choices={sessionsChoices(t)}
          disabled={props.disabled}
          onChange={props.onChange}
          marks={{ "data-dshb-mcp-field": "sessions" }}
        />
      }
    />
  )
}
