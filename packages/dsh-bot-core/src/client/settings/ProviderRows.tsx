import type { ConnectionProviderView } from "../../shared/connections"
import { STATUS_TONES, statusLabelOf } from "../accounts/status-label"
import type { ConnectionsState } from "../connections-model"
import {
  type AssignedTo,
  type ProviderStanding,
  providerIdsOf,
  providerStanding,
  providersOf,
} from "../connections-view"
import type { ConnectorShown } from "../connector-shown"
import type { MessageKey } from "../i18n"
import { localeFormat } from "../locale-format"
import type { Translate } from "../types"
import { Group, NavRow, NoteRow, Row, StatusPill } from "../ui"
import type { PillTone } from "../ui/StatusPill"

function standingShown(standing: ProviderStanding): {
  readonly tone: PillTone
  readonly label: MessageKey
} {
  switch (standing.kind) {
    case "unconfigured":
      return { tone: "warning", label: "connections.standing.unconfigured" }
    case "preparing":
      return { tone: "busy", label: "connections.standing.preparing" }
    case "failed":
      return { tone: "danger", label: "connections.standing.failed" }
    case "attention":
      return {
        tone: STATUS_TONES[standing.status],
        label: statusLabelOf(standing.status, standing.method),
      }
    case "none":
      return { tone: "idle", label: "connections.standing.none" }
    case "connected":
      return { tone: "success", label: "connections.standing.connected" }
  }
}

export function ProviderRows(props: {
  readonly t: Translate
  readonly accounts: ConnectionsState
  readonly views: readonly ConnectorShown[]
  readonly assignedTo: AssignedTo
  onOpen(provider: string): void
}) {
  const { t, accounts, views } = props
  const ids = providerIdsOf(views)
  if (ids.length === 0) return null
  if (accounts.status === "failed") {
    return (
      <Group title={t("connectors.group.accounts")}>
        <NoteRow
          text={t("connections.unavailable", { message: accounts.failure.message })}
          tone="danger"
        />
      </Group>
    )
  }
  const providers: readonly (ConnectionProviderView | string)[] =
    accounts.status === "ready" ? providersOf(accounts.snapshot, views) : ids
  return (
    <Group title={t("connectors.group.accounts")} marks={{ "data-dshb-connectors-accounts": "" }}>
      {providers.map((provider) => {
        if (typeof provider === "string" || accounts.status !== "ready") {
          const id = typeof provider === "string" ? provider : provider.id
          return (
            <Row
              key={id}
              label={t("connections.loading")}
              trailing={<StatusPill tone="busy" label={t("connections.standing.loading")} />}
            />
          )
        }
        const standing = providerStanding(accounts.snapshot, provider, props.assignedTo)
        const shown = standingShown(standing)
        const count =
          standing.kind === "connected" || standing.kind === "attention" ? standing.count : 0
        return (
          <NavRow
            key={provider.id}
            label={provider.name}
            meta={
              standing.kind === "connected" ||
              standing.kind === "attention" ||
              standing.kind === "none"
                ? localeFormat(t).count("connections.count", count)
                : undefined
            }
            trailing={
              <StatusPill
                tone={shown.tone}
                label={t(shown.label)}
                marks={{ "data-dshb-provider-standing": standing.kind }}
              />
            }
            onOpen={() => props.onOpen(provider.id)}
            marks={{ "data-dshb-provider": provider.id }}
          />
        )
      })}
    </Group>
  )
}
