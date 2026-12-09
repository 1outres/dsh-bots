import {
  type ConnectorSubject,
  type ConnectorText,
  workspaceSubject,
} from "../../shared/connectors"
import type {
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorView,
} from "../../shared/workspace-connectors"
import type { BotWorkspacesSnapshot, DshWorkspace } from "../../shared/workspaces"
import { GrantAccessGroup } from "../accounts/GrantAccessGroup"
import type { ConnectionsFeed, ConnectionsState } from "../connections-model"
import { assignedAmong } from "../connections-view"
import { connectorsByState, type SettingEdit } from "../connector-form"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { useObservable } from "../hooks"
import { IconConnectors, IconFolder } from "../icons"
import type { Observable } from "../observable"
import { AccountsPage } from "../settings/AccountsPage"
import { ConnectorPage } from "../settings/ConnectorPage"
import { ConnectorRow } from "../settings/ConnectorRow"
import { type ConnectorSaves, useConnectorSaves } from "../settings/connector-saves"
import { ProviderRows } from "../settings/ProviderRows"
import type { Translate } from "../types"
import {
  BackRow,
  EmptyState,
  ErrorText,
  Group,
  NavRow,
  PageTitle,
  Row,
  useCompactLayout,
} from "../ui"
import type { WorkspaceConnectorsFeed, WorkspaceConnectorsHub } from "./model"
import {
  type WorkspacesPage,
  workspaceAccountsDetail,
  workspaceConnectorDetail,
  workspaceDetail,
  workspacesPageOf,
} from "./pages"
import {
  assignedConnections,
  needsAccount,
  workspaceAssignment,
  workspaceConnectorChange,
} from "./view"

export interface WorkspaceConnectorsSectionDeps {
  readonly workspaces: Observable<BotWorkspacesSnapshot | undefined>
  readonly connectors: WorkspaceConnectorsHub
  readonly connections: ConnectionsFeed
  openConnectionSettings(): void
  text(text: ConnectorText): string
}

type SectionProps = GlobalSettingsSectionProps & WorkspaceConnectorsSectionDeps

type WorkspaceShown = Exclude<WorkspacesPage, { readonly kind: "list" }>

export function WorkspaceConnectorsSection(props: SectionProps) {
  const { t, page } = props
  const listed = useObservable(props.workspaces)
  const shown = workspacesPageOf(page.detail)
  if (listed === undefined) {
    return (
      <Group>
        <Row label={t("workspaceConnectors.loading")} />
      </Group>
    )
  }
  if (shown.kind === "list") {
    return (
      <WorkspaceList
        t={t}
        workspaces={listed.workspaces}
        onOpen={(id) => page.open(workspaceDetail(id))}
      />
    )
  }
  const workspace = listed.workspaces.find((item) => item.workspaceId === shown.workspaceId)
  if (workspace === undefined) {
    return <EmptyState icon={<IconFolder size={28} />} title={t("workspaceConnectors.gone")} />
  }
  return (
    <WorkspaceScreen key={workspace.workspaceId} {...props} shown={shown} workspace={workspace} />
  )
}

function WorkspaceList(props: {
  readonly t: Translate
  readonly workspaces: readonly DshWorkspace[]
  onOpen(workspaceId: string): void
}) {
  const { t, workspaces } = props
  if (workspaces.length === 0) {
    return <EmptyState icon={<IconFolder size={28} />} title={t("workspaceConnectors.none")} />
  }
  return (
    <div className="dshb-settings-groups" data-dshb-workspaces="">
      <Group title={t("global.workspaces")}>
        {workspaces.map((workspace) => (
          <NavRow
            key={workspace.workspaceId}
            label={workspace.title}
            meta={workspace.path}
            onOpen={() => props.onOpen(workspace.workspaceId)}
            marks={{ "data-dshb-workspace": workspace.workspaceId }}
          />
        ))}
      </Group>
    </div>
  )
}

function WorkspaceScreen(
  props: SectionProps & { readonly shown: WorkspaceShown; readonly workspace: DshWorkspace },
) {
  const { shown, page } = props
  const compact = useCompactLayout()
  const nested = shown.kind !== "workspace" && !compact
  return (
    <>
      {nested && <BackRow label={props.workspace.title} onBack={page.back} />}
      <WorkspaceScreenBody {...props} />
    </>
  )
}

function WorkspaceScreenBody(props: SectionProps & { readonly shown: WorkspaceShown }) {
  const { t, shown, page } = props
  const feed = props.connectors.feed(shown.workspaceId)
  const state = useObservable(feed)
  const accounts = useObservable(props.connections)
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("connectors.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return (
      <ErrorText>
        {t("workspaceConnectors.unavailable", { message: state.failure.message })}
      </ErrorText>
    )
  }
  const { snapshot } = state
  if (shown.kind === "connector") {
    const view = snapshot.connectors.find((item) => item.connector.id === shown.connectorId)
    if (view !== undefined) {
      return (
        <WorkspaceConnectorPage
          {...props}
          view={view}
          feed={feed}
          accounts={accounts}
          subject={workspaceSubject(snapshot.workspaceId)}
          openAccounts={(provider) =>
            page.open(workspaceAccountsDetail(snapshot.workspaceId, provider))
          }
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
          assignment={workspaceAssignment(snapshot, feed)}
          provider={provider}
          snapshot={accounts.snapshot}
          connections={props.connections}
          confirm={props.confirm}
          openGlobalSettings={props.openConnectionSettings}
          text={props.text}
        />
      )
    }
  }
  return (
    <WorkspacePage t={t} snapshot={snapshot} accounts={accounts} feed={feed} open={page.open} />
  )
}

function WorkspacePage(props: {
  readonly t: Translate
  readonly snapshot: WorkspaceConnectorsSnapshot
  readonly accounts: ConnectionsState
  readonly feed: WorkspaceConnectorsFeed
  open(detail: string): void
}) {
  const { t, snapshot, feed } = props
  const views = snapshot.connectors
  const { on, off } = connectorsByState(views)
  const list = (group: readonly WorkspaceConnectorView[]) =>
    group.map((view) => (
      <WorkspaceConnectorRow
        key={view.connector.id}
        t={t}
        view={view}
        feed={feed}
        onOpen={() => props.open(workspaceConnectorDetail(snapshot.workspaceId, view.connector.id))}
      />
    ))
  return (
    <div className="dshb-settings-groups" data-dshb-workspace-page={snapshot.workspaceId}>
      <PageTitle>{snapshot.title}</PageTitle>
      {views.length === 0 ? (
        <EmptyState
          icon={<IconConnectors size={28} />}
          title={t("workspaceConnectors.noConnectors")}
        />
      ) : (
        <>
          <ProviderRows
            t={t}
            accounts={props.accounts}
            views={views}
            assignedTo={assignedAmong(assignedConnections(snapshot))}
            onOpen={(provider) =>
              props.open(workspaceAccountsDetail(snapshot.workspaceId, provider))
            }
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
        </>
      )}
    </div>
  )
}

function useWorkspaceConnectorSaves(
  t: Translate,
  view: WorkspaceConnectorView,
  feed: Pick<WorkspaceConnectorsFeed, "configure">,
): ConnectorSaves<SettingEdit> {
  return useConnectorSaves<WorkspaceConnectorView, SettingEdit>({
    t,
    view,
    apply: (stored, edit) =>
      feed.configure(stored.connector.id, workspaceConnectorChange(stored, edit)),
  })
}

function WorkspaceConnectorRow(props: {
  readonly t: Translate
  readonly view: WorkspaceConnectorView
  readonly feed: WorkspaceConnectorsFeed
  onOpen(): void
}) {
  const { t, view } = props
  const saves = useWorkspaceConnectorSaves(t, view, props.feed)
  return (
    <ConnectorRow
      t={t}
      view={view}
      saves={saves}
      note={
        needsAccount(view)
          ? { text: t("workspaceConnectors.connectAccount"), tone: "warning" }
          : undefined
      }
      state={null}
      switchDisabled={false}
      onOpen={props.onOpen}
    />
  )
}

function WorkspaceConnectorPage(
  props: SectionProps & {
    readonly view: WorkspaceConnectorView
    readonly feed: WorkspaceConnectorsFeed
    readonly accounts: ConnectionsState
    readonly subject: ConnectorSubject
    openAccounts(provider: string): void
  },
) {
  const { t, view, feed } = props
  const saves = useWorkspaceConnectorSaves(t, view, feed)
  const provider = view.connector.connections?.provider
  return (
    <ConnectorPage
      t={t}
      text={props.text}
      subject="workspace"
      view={view}
      saves={saves}
      state={null}
      switchDisabled={false}
      notes={
        needsAccount(view) && provider !== undefined ? (
          <Group marks={{ "data-dshb-connector-account-needed": "" }}>
            <NavRow
              label={t("workspaceConnectors.connectAccount")}
              onOpen={() => props.openAccounts(provider)}
            />
          </Group>
        ) : null
      }
      access={
        <GrantAccessGroup
          t={t}
          text={props.text}
          view={view}
          subject={props.subject}
          connections={props.connections}
          accounts={props.accounts}
        />
      }
      settingsRows={null}
      extra={null}
      permissions={feed}
      confirm={props.confirm}
    />
  )
}
