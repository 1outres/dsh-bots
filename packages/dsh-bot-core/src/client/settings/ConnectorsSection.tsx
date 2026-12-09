import {
  type BotConnectorView,
  botSubject,
  type ConnectorSwitchBlock,
  type ConnectorText,
} from "../../shared/connectors"
import { botAssignment } from "../accounts/assignment"
import type { ConnectionsFeed } from "../connections-model"
import { assignedToBot } from "../connections-view"
import { connectorsByState, switchBlockOf } from "../connector-form"
import type { ConnectorsFeed, ConnectorsHub } from "../connectors-hub"
import { useObservable } from "../hooks"
import { IconConnectors } from "../icons"
import type { SendersFeed } from "../senders/model"
import type { Translate } from "../types"
import { EmptyState, ErrorText, Group, Row } from "../ui"
import { AccountsPage } from "./AccountsPage"
import { ConnectorDetail, ReadinessPill } from "./ConnectorDetail"
import { ConnectorRow } from "./ConnectorRow"
import { useBotConnectorSaves } from "./connector-saves"
import { switchBlockText } from "./connector-switch"
import {
  accountsDetail,
  connectorDetail,
  connectorsPageOf,
  sendersDetail,
} from "./connectors-pages"
import { ProviderRows } from "./ProviderRows"
import { SenderPolicyPage } from "./SenderPolicyPage"
import type { SettingsSectionProps } from "./sections"

export interface ConnectorsSectionDeps {
  readonly connectors: ConnectorsHub
  readonly connections: ConnectionsFeed
  readonly senders: SendersFeed
  openConnectionSettings(): void
  text(text: ConnectorText): string
}

export function ConnectorsSection(props: SettingsSectionProps & ConnectorsSectionDeps) {
  const { t, bot, page, connectors, connections } = props
  const feed = connectors.feed(bot.id)
  const state = useObservable(feed)
  const accounts = useObservable(connections)
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("connectors.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return <ErrorText>{t("connectors.unavailable", { message: state.failure.message })}</ErrorText>
  }
  const views = state.snapshot.connectors
  const { spec } = state.snapshot
  const shown = connectorsPageOf(page.detail)
  if (shown.kind === "connector") {
    const view = views.find((item) => item.connector.id === shown.connectorId)
    if (view !== undefined) {
      return (
        <ConnectorDetail
          t={t}
          text={props.text}
          view={view}
          block={switchBlockOf(view, views, spec)}
          feed={feed}
          subject={botSubject(bot.id)}
          connections={connections}
          accounts={accounts}
          confirm={props.confirm}
          senders={props.senders}
          openSenders={(connectionId) => page.open(sendersDetail(view.connector.id, connectionId))}
        />
      )
    }
  }
  if (shown.kind === "senders") {
    const view = views.find((item) => item.connector.id === shown.connectorId)
    if (view !== undefined) {
      return (
        <SenderPolicyPage
          t={t}
          text={props.text}
          view={view}
          connectionId={shown.connectionId}
          senders={props.senders}
          confirm={props.confirm}
        />
      )
    }
  }
  if (shown.kind === "accounts" && accounts.status === "ready") {
    const provider = accounts.snapshot.providers.find((item) => item.id === shown.provider)
    if (provider !== undefined) {
      return (
        <AccountsPage
          t={t}
          assignment={botAssignment(bot.id, connections)}
          provider={provider}
          snapshot={accounts.snapshot}
          connections={connections}
          confirm={props.confirm}
          openGlobalSettings={props.openConnectionSettings}
          text={props.text}
        />
      )
    }
  }
  if (views.length === 0) {
    return (
      <EmptyState
        icon={<IconConnectors size={28} />}
        title={t("connectors.none")}
        marks={{ "data-dshb-connectors-none": "" }}
      />
    )
  }
  const { on, off } = connectorsByState(views)
  const list = (group: readonly BotConnectorView[]) =>
    group.map((view) => (
      <BotConnectorRow
        key={view.connector.id}
        t={t}
        view={view}
        block={switchBlockOf(view, views, spec)}
        feed={feed}
        onOpen={() => page.open(connectorDetail(view.connector.id))}
      />
    ))
  return (
    <div className="dshb-settings-groups" data-dshb-connectors="">
      <ProviderRows
        t={t}
        accounts={accounts}
        views={views}
        assignedTo={assignedToBot(bot.id)}
        onOpen={(provider) => page.open(accountsDetail(provider))}
      />
      {on.length > 0 && (
        <Group title={t("connectors.group.on")} marks={{ "data-dshb-connectors-on": "" }}>
          {list(on)}
        </Group>
      )}
      {off.length > 0 && (
        <Group title={t("connectors.group.off")} marks={{ "data-dshb-connectors-off": "" }}>
          {list(off)}
        </Group>
      )}
    </div>
  )
}

function BotConnectorRow(props: {
  readonly t: Translate
  readonly view: BotConnectorView
  readonly block: ConnectorSwitchBlock | undefined
  readonly feed: ConnectorsFeed
  onOpen(): void
}) {
  const { t, view, block } = props
  const saves = useBotConnectorSaves(t, view, props.feed)
  return (
    <ConnectorRow
      t={t}
      view={view}
      saves={saves}
      note={
        block === undefined
          ? undefined
          : {
              text: (
                <span data-dshb-connector-switch-block={block.kind}>
                  {switchBlockText(t, view.connector.name, block)}
                </span>
              ),
            }
      }
      state={<ReadinessPill t={t} view={view} />}
      switchDisabled={block !== undefined}
      onOpen={props.onOpen}
    />
  )
}
