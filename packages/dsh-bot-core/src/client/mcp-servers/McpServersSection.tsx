import { useState } from "react"
import type { ConnectorText } from "../../shared/connectors"
import { MCP_SERVER_NAME_MAX, type McpServerView, mcpProviderIdOf } from "../../shared/mcp-servers"
import { AccountsGroup } from "../accounts/AccountsGroup"
import type { ConnectionsFeed } from "../connections-model"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { useObservable } from "../hooks"
import type { Observable } from "../observable"
import type { Translate } from "../types"
import {
  AddRow,
  ButtonRow,
  Code,
  ErrorText,
  Group,
  NavRow,
  NoteRow,
  PageTitle,
  Row,
  StatusPill,
  TextFieldRow,
  TextInput,
  usePendingEdit,
} from "../ui"
import { AuthorizationGroup } from "./AuthorizationGroup"
import { type McpServerActions, mcpServerActions } from "./actions"
import { ConnectionFields } from "./ConnectionFields"
import {
  connectionChangeOf,
  connectionDraftBlock,
  connectionDraftOf,
  EMPTY_SERVER_DRAFT,
  type McpConnectionDraft,
  type McpServerDraft,
  serverDraftBlock,
} from "./draft"
import { FormActions } from "./FormActions"
import type { McpServersFeed } from "./feed"
import type { McpLoadBot } from "./load-bots"
import { problemOf, showsAuthorization } from "./oauth"
import { MCP_ADD_DETAIL, mcpServerDetail, mcpServersPageOf } from "./pages"
import { SessionsRow } from "./SessionsRow"
import { ToolsGroup } from "./ToolsGroup"
import {
  accountsOf,
  authText,
  hasAccounts,
  serverMeta,
  showsAuth,
  stateLook,
  transportText,
} from "./view"

export interface McpServersSectionDeps {
  readonly mcpServers: McpServersFeed
  readonly connections: ConnectionsFeed
  readonly loadBots: Observable<readonly McpLoadBot[]>
  text(text: ConnectorText): string
}

type SectionProps = GlobalSettingsSectionProps & McpServersSectionDeps

interface PageFailure {
  readonly detail: string | null
  readonly message: string
}

export function McpServersSection(props: SectionProps) {
  const { t, mcpServers, page, confirm } = props
  const state = useObservable(mcpServers)
  const [failed, setFailed] = useState<PageFailure | null>(null)
  const actions = mcpServerActions({
    t,
    servers: mcpServers,
    origin: () => window.location.origin,
    confirm,
    back: page.back,
    fail: (message) => setFailed(message === null ? null : { detail: page.detail, message }),
  })
  const failure = failed?.detail === page.detail ? failed.message : null
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("mcp.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return <ErrorText>{t("mcp.unavailable", { message: state.failure.message })}</ErrorText>
  }
  const { servers } = state.snapshot
  const shown = mcpServersPageOf(page.detail)
  switch (shown.kind) {
    case "add":
      return (
        <AddServerPage
          t={t}
          taken={servers.map((server) => server.id)}
          actions={actions}
          failure={failure}
          onCancel={page.back}
          onSaved={page.replace}
        />
      )
    case "server": {
      const server = servers.find((item) => item.id === shown.id)
      if (server !== undefined) {
        return (
          <ServerPage
            key={server.id}
            {...props}
            server={server}
            actions={actions}
            failure={failure}
          />
        )
      }
      break
    }
    case "list":
      break
  }
  return <ServerList t={t} servers={servers} onOpen={page.open} />
}

function ServerList(props: {
  readonly t: Translate
  readonly servers: readonly McpServerView[]
  onOpen(detail: string): void
}) {
  const { t, servers, onOpen } = props
  return (
    <Group title={t("mcp.servers")} marks={{ "data-dshb-mcp-servers": "" }}>
      {servers.map((server) => {
        const look = stateLook(server.state)
        return (
          <NavRow
            key={server.id}
            label={server.name}
            meta={serverMeta(server)}
            trailing={<StatusPill tone={look.tone} label={t(look.label)} />}
            onOpen={() => onOpen(mcpServerDetail(server.id))}
            marks={{ "data-dshb-mcp-server": server.id }}
          />
        )
      })}
      <AddRow
        label={t("mcp.add")}
        onAdd={() => onOpen(MCP_ADD_DETAIL)}
        marks={{ "data-dshb-mcp-add": "" }}
      />
    </Group>
  )
}

function AddServerPage(props: {
  readonly t: Translate
  readonly taken: readonly string[]
  readonly actions: Pick<McpServerActions, "create">
  readonly failure: string | null
  onCancel(): void
  onSaved(detail: string): void
}) {
  const { t, actions } = props
  const [draft, setDraft] = useState<McpServerDraft>(EMPTY_SERVER_DRAFT)
  const [busy, setBusy] = useState(false)
  usePendingEdit(draft !== EMPTY_SERVER_DRAFT)
  const change = (next: Partial<McpServerDraft>) => setDraft((current) => ({ ...current, ...next }))
  const save = async () => {
    setBusy(true)
    try {
      const detail = await actions.create(draft)
      if (detail !== null) {
        setDraft(EMPTY_SERVER_DRAFT)
        props.onSaved(detail)
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dshb-settings-groups" data-dshb-mcp-add-page="">
      <PageTitle>{t("mcp.add")}</PageTitle>
      <Group>
        <Row
          label={t("mcp.field.id")}
          trailing={
            <TextInput
              value={draft.id}
              label={t("mcp.field.id")}
              placeholder="notes"
              disabled={busy}
              onChange={(id) => change({ id })}
              marks={{ "data-dshb-mcp-field": "id" }}
            />
          }
        />
        <Row
          label={t("mcp.field.name")}
          trailing={
            <TextInput
              value={draft.name}
              label={t("mcp.field.name")}
              maxLength={MCP_SERVER_NAME_MAX}
              disabled={busy}
              onChange={(name) => change({ name })}
              marks={{ "data-dshb-mcp-field": "name" }}
            />
          }
        />
        <SessionsRow
          t={t}
          value={draft.sessions}
          disabled={busy}
          onChange={(sessions) => change({ sessions })}
        />
        <ConnectionFields t={t} draft={draft} busy={busy} onChange={change} />
        <FormActions
          t={t}
          block={serverDraftBlock(draft, props.taken)}
          busy={busy}
          saveLabel={t("mcp.saveDraft")}
          saveMarks={{ "data-dshb-mcp-save-draft": "" }}
          onCancel={props.onCancel}
          onSave={() => void save()}
        />
      </Group>
      {props.failure !== null && <ErrorText>{props.failure}</ErrorText>}
    </div>
  )
}

function ServerPage(
  props: SectionProps & {
    readonly server: McpServerView
    readonly actions: McpServerActions
    readonly failure: string | null
  },
) {
  const { t, server, actions, connections, text } = props
  const [changing, setChanging] = useState<McpConnectionDraft | null>(null)
  const connectionsState = useObservable(connections)
  const look = stateLook(server.state)
  const snapshot = connectionsState.status === "ready" ? connectionsState.snapshot : undefined
  const provider = snapshot?.providers.find((item) => item.id === mcpProviderIdOf(server.id))
  const connectorProblem = problemOf(server, "connector")
  return (
    <div className="dshb-settings-groups" data-dshb-mcp-page={server.id}>
      <PageTitle trailing={<StatusPill tone={look.tone} label={t(look.label)} />}>
        {server.name}
      </PageTitle>
      <Group>
        <TextFieldRow
          label={t("mcp.field.name")}
          value={server.name}
          maxLength={MCP_SERVER_NAME_MAX}
          validate={(value) =>
            value.trim() === ""
              ? t("mcp.block.name-empty")
              : value.trim().length > MCP_SERVER_NAME_MAX
                ? t("mcp.block.name-long")
                : null
          }
          commit={(value) => actions.rename(server.id, value.trim())}
          marks={{ "data-dshb-mcp-field": "name" }}
        />
        <SessionsRow
          t={t}
          value={server.sessions}
          onChange={(sessions) => void actions.setSessions(server.id, sessions)}
        />
        {changing === null && (
          <>
            <Row
              label={t("mcp.field.transport")}
              meta={transportText(t, server.transport)}
              trailing={<Code>{serverMeta(server)}</Code>}
            />
            {showsAuth(server) && (
              <Row label={t("mcp.field.auth")} meta={authText(t, server.auth)} />
            )}
            <ButtonRow
              label={t("mcp.change")}
              onClick={() => setChanging(connectionDraftOf(server))}
              marks={{ "data-dshb-mcp-change": "" }}
            />
          </>
        )}
        {connectorProblem !== undefined && (
          <NoteRow
            text={text(connectorProblem)}
            tone="danger"
            marks={{ "data-dshb-mcp-connector-problem": "" }}
          />
        )}
      </Group>
      {changing !== null && (
        <ChangeConnectionGroup
          t={t}
          server={server}
          initial={changing}
          actions={actions}
          onClose={() => setChanging(null)}
        />
      )}
      {showsAuthorization(server) && (
        <AuthorizationGroup
          t={t}
          server={server}
          snapshot={snapshot}
          connections={connections}
          actions={actions}
          text={text}
        />
      )}
      {hasAccounts(server) &&
        (snapshot === undefined || provider === undefined ? (
          <Group title={t("connections.group")}>
            <Row label={t("connections.loading")} />
          </Group>
        ) : (
          <AccountsGroup
            t={t}
            title={t("connections.group")}
            provider={provider}
            snapshot={snapshot}
            connections={connections}
            confirm={props.confirm}
            addsWithoutAssignment
            text={text}
          />
        ))}
      <ToolsGroup
        t={t}
        server={server}
        accounts={snapshot === undefined ? [] : accountsOf(snapshot, server)}
        loadBots={props.loadBots}
        actions={actions}
        text={text}
      />
      <Group>
        <ButtonRow
          label={t("mcp.delete")}
          tone="danger"
          onClick={() => void actions.deleteServer(server)}
          marks={{ "data-dshb-mcp-delete": "" }}
        />
      </Group>
      {props.failure !== null && <ErrorText>{props.failure}</ErrorText>}
    </div>
  )
}

function ChangeConnectionGroup(props: {
  readonly t: Translate
  readonly server: McpServerView
  readonly initial: McpConnectionDraft
  readonly actions: Pick<McpServerActions, "changeConnection">
  onClose(): void
}) {
  const { t, server, actions } = props
  const [draft, setDraft] = useState<McpConnectionDraft>(props.initial)
  const [busy, setBusy] = useState(false)
  usePendingEdit(draft !== props.initial)
  const save = async () => {
    setBusy(true)
    try {
      if (await actions.changeConnection(server, connectionChangeOf(server, draft))) {
        props.onClose()
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <Group title={t("mcp.change.group")} marks={{ "data-dshb-mcp-changing": "" }}>
      <ConnectionFields
        t={t}
        draft={draft}
        busy={busy}
        onChange={(next) => setDraft((current) => ({ ...current, ...next }))}
      />
      <FormActions
        t={t}
        block={connectionDraftBlock(draft)}
        busy={busy}
        saveLabel={t("mcp.change.save")}
        saveMarks={{ "data-dshb-mcp-change-save": "" }}
        onCancel={props.onClose}
        onSave={() => void save()}
      />
    </Group>
  )
}
