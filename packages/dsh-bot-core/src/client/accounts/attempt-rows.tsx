import type { ConnectionAttemptView, ConnectionProviderView } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import { LinkRow, Row, StatusPill } from "../ui"
import type { PillTone } from "../ui/StatusPill"

const ATTEMPT: Readonly<
  Record<
    ConnectionAttemptView["state"]["kind"],
    { readonly tone: PillTone; readonly label: MessageKey; readonly state: MessageKey }
  >
> = {
  waiting: {
    tone: "busy",
    label: "connections.attempt.waiting",
    state: "connections.attempt.state.waiting",
  },
  exchanging: {
    tone: "busy",
    label: "connections.attempt.exchanging",
    state: "connections.attempt.state.exchanging",
  },
  step: {
    tone: "busy",
    label: "connections.attempt.step",
    state: "connections.attempt.state.step",
  },
  submitting: {
    tone: "busy",
    label: "connections.attempt.submitting",
    state: "connections.attempt.state.submitting",
  },
  connected: {
    tone: "success",
    label: "connections.attempt.connected",
    state: "connections.attempt.state.connected",
  },
  failed: {
    tone: "danger",
    label: "connections.attempt.failed",
    state: "connections.attempt.state.failed",
  },
  cancelled: {
    tone: "idle",
    label: "connections.attempt.cancelled",
    state: "connections.attempt.state.cancelled",
  },
}

export interface AttemptLook {
  readonly label: string
  readonly tone: PillTone
  readonly state: string
}

export function attemptLook(
  t: Translate,
  text: (value: ConnectorText) => string,
  state: ConnectionAttemptView["state"],
  managedFailure?: ConnectorText,
): AttemptLook {
  const look = ATTEMPT[state.kind]
  return {
    label:
      state.kind === "failed"
        ? t(look.label, { reason: text(managedFailure ?? state.reason) })
        : t(look.label),
    tone: look.tone,
    state: t(look.state),
  }
}

export function AttemptRow(props: {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly attempt: ConnectionAttemptView | undefined
  readonly managedFailure?: ConnectorText
}) {
  const { t, text, attempt, managedFailure } = props
  if (attempt === undefined || attempt.state.kind === "connected") return null
  const look = attemptLook(t, text, attempt.state, managedFailure)
  return (
    <Row
      label={look.label}
      trailing={<StatusPill tone={look.tone} label={look.state} />}
      marks={{ "data-dshb-connections-attempt": attempt.state.kind }}
    />
  )
}

export function BlockedSignInLink(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly link: string | undefined
}) {
  const { t, provider, link } = props
  if (link === undefined) return null
  return (
    <LinkRow
      label={t("connections.connect.link", { provider: provider.name })}
      meta={t("connections.connect.blocked")}
      href={link}
    />
  )
}
