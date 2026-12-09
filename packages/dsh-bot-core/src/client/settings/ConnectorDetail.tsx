import { useState } from "react"
import { CONNECTOR_EVENT_DELIVERIES, type ConnectorEventDelivery } from "../../shared/connections"
import type {
  BotConnectorEventsView,
  BotConnectorView,
  ConnectorEventKind,
  ConnectorReadiness,
  ConnectorSubject,
  ConnectorSwitchBlock,
  ConnectorText,
  ConnectorUnavailableCause,
} from "../../shared/connectors"
import { GrantAccessGroup } from "../accounts/GrantAccessGroup"
import type { ConnectionsFeed, ConnectionsState } from "../connections-model"
import { type ConnectorEdit, READINESS_TONE } from "../connector-form"
import { ConnectorPreparing } from "../connector-preparing"
import type { ConnectorsFeed } from "../connectors-hub"
import type { MessageKey } from "../i18n"
import { localeFormat } from "../locale-format"
import type { SendersFeed } from "../senders/model"
import type { Translate } from "../types"
import { Button, Group, Row, Select, StatusPill, Tag } from "../ui"
import { ConnectorPage } from "./ConnectorPage"
import { type ConnectorSaves, useBotConnectorSaves } from "./connector-saves"
import { switchBlockText } from "./connector-switch"
import { failureText } from "./failure-text"
import { READINESS_LABEL } from "./readiness-label"
import { SenderAccounts } from "./SenderAccounts"
import type { SettingsSectionProps } from "./sections"

const UNAVAILABLE_LABEL: Readonly<Record<ConnectorUnavailableCause, MessageKey>> = {
  accounts: "connectors.detail.unavailableAccounts",
  environment: "connectors.detail.unavailable",
  requirements: "connectors.detail.unavailableRequirements",
}

export interface ConnectorDetailProps {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly view: BotConnectorView
  readonly block: ConnectorSwitchBlock | undefined
  readonly feed: ConnectorsFeed
  readonly subject: ConnectorSubject
  readonly connections: ConnectionsFeed
  readonly accounts: ConnectionsState
  readonly confirm: SettingsSectionProps["confirm"]
  readonly senders: SendersFeed
  openSenders(connectionId: string): void
}

const DELIVERY_LABEL: Readonly<Record<ConnectorEventDelivery, MessageKey>> = {
  off: "connectors.events.off",
  notify: "connectors.events.notify",
  queue: "connectors.events.queue",
}

export function ReadinessPill({
  t,
  view,
}: {
  readonly t: Translate
  readonly view: BotConnectorView
}) {
  if (!view.enabled) return null
  return (
    <StatusPill
      tone={READINESS_TONE[view.readiness.state]}
      label={t(READINESS_LABEL[view.readiness.state])}
      marks={{ "data-dshb-connector-state": view.readiness.state }}
    />
  )
}

export function ConnectorDetail(props: ConnectorDetailProps) {
  const { t, text, view, block, feed } = props
  const { connector } = view
  const saves = useBotConnectorSaves(t, view, feed)
  return (
    <ConnectorPage
      t={t}
      text={text}
      subject="bot"
      view={view}
      saves={saves}
      state={<ReadinessPill t={t} view={view} />}
      switchDisabled={block !== undefined}
      notes={
        <>
          {block !== undefined && (
            <Group marks={{ "data-dshb-connector-switch-block": block.kind }}>
              <Row label={switchBlockText(t, connector.name, block)} />
            </Group>
          )}
          <Readiness t={t} text={text} view={view} retry={() => feed.retry(connector.id)} />
        </>
      }
      access={
        <GrantAccessGroup
          t={t}
          text={text}
          view={view}
          subject={props.subject}
          connections={props.connections}
          accounts={props.accounts}
        />
      }
      settingsRows={
        connector.events !== undefined && view.events !== undefined ? (
          <EventsRow
            t={t}
            text={text}
            kinds={connector.events.kinds}
            events={view.events}
            saves={saves}
          />
        ) : null
      }
      extra={
        connector.senders === undefined ? null : (
          <SenderAccounts t={t} view={view} senders={props.senders} open={props.openSenders} />
        )
      }
      permissions={feed}
      confirm={props.confirm}
    />
  )
}

function EventsRow(props: {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly kinds: readonly ConnectorEventKind[]
  readonly events: BotConnectorEventsView
  readonly saves: ConnectorSaves<ConnectorEdit>
}) {
  const { t, text, kinds, events, saves } = props
  return (
    <Row
      label={t("connectors.events.label")}
      meta={kinds.map((kind) => text(kind.label)).join(", ")}
      trailing={
        <>
          {events.waiting > 0 && (
            <Tag marks={{ "data-dshb-connector-waiting": "" }}>
              {localeFormat(t).count("connectors.events.waiting", events.waiting)}
            </Tag>
          )}
          <Select
            value={events.delivery}
            choices={CONNECTOR_EVENT_DELIVERIES.map((delivery) => ({
              value: delivery,
              label: t(DELIVERY_LABEL[delivery]),
            }))}
            label={t("connectors.events.label")}
            onChange={(delivery) => saves.pick({ kind: "events", delivery })}
            marks={{ "data-dshb-connector-events": "" }}
          />
        </>
      }
    />
  )
}

function Readiness(props: {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly view: BotConnectorView
  retry(): Promise<unknown>
}) {
  const { t, text, view } = props
  const { readiness } = view
  switch (readiness.state) {
    case "disabled":
    case "ready":
      return null
    case "unavailable":
      return (
        <Group marks={{ "data-dshb-connector-readiness": "unavailable" }}>
          <Row label={t(UNAVAILABLE_LABEL[readiness.cause])} meta={readiness.reason} />
        </Group>
      )
    case "preparing":
      return (
        <Group marks={{ "data-dshb-connector-readiness": "preparing" }}>
          <ConnectorPreparing
            t={t}
            text={text}
            readiness={readiness}
            {...(view.connector.preparation?.hint === undefined
              ? {}
              : { hint: view.connector.preparation.hint })}
          />
        </Group>
      )
    case "failed":
      return <Failed t={t} readiness={readiness} retry={props.retry} />
  }
}

function Failed(props: {
  readonly t: Translate
  readonly readiness: Extract<ConnectorReadiness, { readonly state: "failed" }>
  retry(): Promise<unknown>
}) {
  const { t, readiness } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      await props.retry()
    } catch (cause) {
      setError(failureText(t, cause))
    } finally {
      setBusy(false)
    }
  }
  const retryAt =
    readiness.retryAt === undefined
      ? undefined
      : t("connectors.detail.retryAt", { time: localeFormat(t).instant(readiness.retryAt, "time") })
  return (
    <Group marks={{ "data-dshb-connector-readiness": "failed" }}>
      <Row
        label={t("connectors.detail.failed")}
        meta={error ?? readiness.reason}
        metaTone="danger"
        trailing={
          <>
            {retryAt !== undefined && <span className="dshb-ui-row-meta">{retryAt}</span>}
            <Button
              variant="row"
              disabled={busy}
              onClick={() => void run()}
              marks={{ "data-dshb-connector-retry": "" }}
            >
              {busy ? t("connectors.retrying") : t("connectors.retry")}
            </Button>
          </>
        }
      />
    </Group>
  )
}
