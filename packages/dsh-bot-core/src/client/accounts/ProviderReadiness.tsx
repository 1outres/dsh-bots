import type { ConnectionProviderReadiness, ConnectionProviderView } from "../../shared/connections"
import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import { Group, Row, StatusPill, Tag } from "../ui"
import type { PillTone } from "../ui/StatusPill"

const READINESS: Readonly<
  Record<
    ConnectionProviderReadiness["state"],
    { readonly tone: PillTone; readonly label: MessageKey }
  >
> = {
  preparing: { tone: "busy", label: "connections.readiness.preparing" },
  ready: { tone: "success", label: "connections.readiness.ready" },
  failed: { tone: "danger", label: "connections.readiness.failed" },
}

export function readinessDetail(
  t: Translate,
  readiness: ConnectionProviderReadiness,
): string | undefined {
  switch (readiness.state) {
    case "preparing":
      return readiness.step
    case "ready":
      return undefined
    case "failed":
      return t(`connections.readiness.failure.${readiness.code}`)
  }
}

export function ReadinessRow(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly readiness: ConnectionProviderReadiness
}) {
  const { t, provider, readiness } = props
  const shown = READINESS[readiness.state]
  return (
    <Row
      label={t("connections.readiness", { provider: provider.name })}
      description={readinessDetail(t, readiness)}
      trailing={<StatusPill tone={shown.tone} label={t(shown.label)} />}
      marks={{ "data-dshb-provider-readiness": readiness.state }}
    />
  )
}

export function ProviderReadinessGroup(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly readiness: ConnectionProviderReadiness
}) {
  const { t, provider } = props
  return (
    <Group
      title={provider.name}
      tag={provider.development ? <Tag>{t("connections.dev")}</Tag> : undefined}
    >
      <ReadinessRow {...props} />
    </Group>
  )
}
