import { useState } from "react"
import type { BotConnectionsSnapshot } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { type McpServerView, mcpProviderIdOf } from "../../shared/mcp-servers"
import { ConfiguredClientRows, RedirectUriRow } from "../accounts/OAuthClientRows"
import type { ConnectionsFeed } from "../connections-model"
import type { Translate } from "../types"
import { Button, Code, type DataMarks, Group, NoteRow, Row, StatusPill } from "../ui"
import type { McpServerActions } from "./actions"
import { type McpOAuthClientLook, oauthClientLookOf, problemOf } from "./oauth"

export interface AuthorizationGroupProps {
  readonly t: Translate
  readonly server: McpServerView
  readonly snapshot: BotConnectionsSnapshot | undefined
  readonly connections: Pick<ConnectionsFeed, "configureClient">
  readonly actions: Pick<McpServerActions, "discover" | "registerClient">
  text(text: ConnectorText): string
}

export function AuthorizationGroup(props: AuthorizationGroupProps) {
  const { t, server, actions, text } = props
  const problem = problemOf(server, "authorization")
  const discover = (
    <RowAction
      label={t("mcp.oauth.discover")}
      busyLabel={t("mcp.oauth.discovering")}
      run={() => actions.discover(server.id)}
      marks={{ "data-dshb-mcp-oauth-discover": "" }}
    />
  )
  return (
    <Group title={t("mcp.oauth.group")} marks={{ "data-dshb-mcp-oauth": server.id }}>
      {server.oauth === undefined ? (
        <Row label={t("mcp.oauth.server")} meta={t("mcp.oauth.unread")} trailing={discover} />
      ) : (
        <Row
          label={t("mcp.oauth.server")}
          trailing={
            <>
              <Code>{server.oauth.authorizationServer}</Code>
              {discover}
            </>
          }
          marks={{ "data-dshb-mcp-oauth-server": server.oauth.authorizationServer }}
        />
      )}
      <ClientRows {...props} look={oauthClientLookOf(props.snapshot, server)} />
      {problem !== undefined && (
        <NoteRow text={text(problem)} tone="danger" marks={{ "data-dshb-mcp-oauth-problem": "" }} />
      )}
    </Group>
  )
}

function ClientRows(props: AuthorizationGroupProps & { readonly look: McpOAuthClientLook }) {
  const { t, server, look, actions } = props
  switch (look.kind) {
    case "loading":
      return <Row label={t("connections.loading")} />
    case "missing":
      return null
    case "registered":
      return (
        <Row
          label={t("oauth.client")}
          trailing={
            <>
              <StatusPill
                tone={look.registered ? "success" : "idle"}
                label={look.registered ? t("oauth.registered") : t("oauth.notRegistered")}
              />
              <RowAction
                label={look.registered ? t("mcp.oauth.reregister") : t("mcp.oauth.register")}
                busyLabel={t("mcp.oauth.registering")}
                run={() => actions.registerClient(server, look.registered)}
                marks={{ "data-dshb-mcp-oauth-register": "" }}
              />
            </>
          }
          marks={{ "data-dshb-mcp-oauth-registered": look.registered ? "on" : "off" }}
        />
      )
    case "configured":
      return (
        <>
          <RedirectUriRow t={t} callbackPath={look.callbackPath} />
          <ConfiguredClientRows
            t={t}
            providerId={mcpProviderIdOf(server.id)}
            client={look.client}
            connections={props.connections}
          />
        </>
      )
  }
}

function RowAction(props: {
  readonly label: string
  readonly busyLabel: string
  readonly marks: DataMarks
  run(): Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      await props.run()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="row" disabled={busy} onClick={() => void run()} marks={props.marks}>
      {busy ? props.busyLabel : props.label}
    </Button>
  )
}
