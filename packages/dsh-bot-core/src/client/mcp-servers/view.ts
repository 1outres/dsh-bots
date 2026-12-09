import type { BotConnectionsSnapshot, ConnectionView } from "../../shared/connections"
import { CONNECTOR_SESSIONS, type ConnectorSessions } from "../../shared/connectors"
import {
  type McpServerAuth,
  type McpServerDefinition,
  type McpServerState,
  type McpServerTransport,
  type McpToolDifference,
  mcpProviderIdOf,
} from "../../shared/mcp-servers"
import type { MessageKey } from "../i18n"
import type { SettingsBadge } from "../settings-frame/sections"
import type { Translate } from "../types"
import type { Choice, PillTone } from "../ui"
import type { McpAuthKind, McpDraftBlock, McpHeaderKind, McpTransportKind } from "./draft"
import type { McpServersState } from "./feed"
import type { McpLoadMissing } from "./load"

export interface McpStateLook {
  readonly tone: PillTone
  readonly label: MessageKey
}

const STATE_LOOK: Readonly<Record<McpServerState, McpStateLook>> = {
  draft: { tone: "idle", label: "mcp.state.draft" },
  active: { tone: "success", label: "mcp.state.active" },
  changed: { tone: "warning", label: "mcp.state.changed" },
}

export const stateLook = (state: McpServerState): McpStateLook => STATE_LOOK[state]

export function serverMeta(server: McpServerDefinition): string {
  switch (server.transport.kind) {
    case "http":
      return server.transport.url
    case "stdio":
      return server.transport.command
  }
}

export const TRANSPORT_LABEL: Readonly<Record<McpTransportKind, MessageKey>> = {
  http: "mcp.transport.http",
  stdio: "mcp.transport.stdio",
}

export const AUTH_LABEL: Readonly<Record<McpAuthKind, MessageKey>> = {
  none: "mcp.auth.none",
  header: "mcp.auth.header",
  oauth: "mcp.auth.oauth",
}

export const HEADER_LABEL: Readonly<Record<McpHeaderKind, MessageKey>> = {
  bearer: "mcp.header.bearer",
  header: "mcp.header.named",
}

export function transportText(t: Translate, transport: McpServerTransport): string {
  switch (transport.kind) {
    case "http":
      return t("mcp.transport.http")
    case "stdio":
      return t("mcp.transport.stdio")
  }
}

export function authText(t: Translate, auth: McpServerAuth): string {
  switch (auth.kind) {
    case "none":
      return t("mcp.auth.none")
    case "header":
      return auth.header.kind === "bearer"
        ? t("mcp.auth.header.bearer.value")
        : t("mcp.auth.header.named.value", { name: auth.header.name })
    case "oauth":
      return auth.scopes.length === 0
        ? t("mcp.auth.oauth")
        : t("mcp.auth.oauth.value", { scopes: auth.scopes.join(" ") })
  }
}

const SESSIONS_LABEL: Readonly<Record<ConnectorSessions, MessageKey>> = {
  main: "mcp.sessions.main",
  working: "mcp.sessions.working",
  bot: "mcp.sessions.bot",
}

export const SESSIONS_MEANING: Readonly<Record<ConnectorSessions, MessageKey>> = {
  main: "mcp.sessions.main.meaning",
  working: "mcp.sessions.working.meaning",
  bot: "mcp.sessions.bot.meaning",
}

export const sessionsChoices = (t: Translate): readonly Choice<ConnectorSessions>[] =>
  CONNECTOR_SESSIONS.map((sessions) => ({ value: sessions, label: t(SESSIONS_LABEL[sessions]) }))

export const DIFFERENCE_LABEL: Readonly<Record<McpToolDifference["kind"], MessageKey>> = {
  added: "mcp.difference.added",
  removed: "mcp.difference.removed",
  changed: "mcp.difference.changed",
}

export const blockText = (t: Translate, block: McpDraftBlock): string =>
  "name" in block
    ? t(`mcp.block.${block.kind}`, { name: block.name })
    : t(`mcp.block.${block.kind}`)

export function hasAccounts(server: McpServerDefinition): boolean {
  switch (server.transport.kind) {
    case "http":
      return server.auth.kind !== "none"
    case "stdio":
      return server.transport.accountEnv.length > 0
  }
}

export const showsAuth = (server: McpServerDefinition): boolean => server.transport.kind === "http"

export const LOAD_MISSING_LABEL: Readonly<Record<McpLoadMissing, MessageKey>> = {
  account: "mcp.tools.noAccount",
  bot: "mcp.tools.noBot",
  "bot-account": "mcp.tools.noBotAccount",
}

export function accountsOf(
  snapshot: BotConnectionsSnapshot,
  server: McpServerDefinition,
): readonly ConnectionView[] {
  const provider = mcpProviderIdOf(server.id)
  return snapshot.connections.filter((connection) => connection.provider === provider)
}

const ATTENTION: SettingsBadge = { tone: "warning", label: (t) => t("mcp.state.changed") }

export function mcpServersBadge(state: McpServersState): SettingsBadge | null {
  if (state.status !== "ready") return null
  return state.snapshot.servers.some((server) => server.state === "changed") ? ATTENTION : null
}
