import { type JsonSchemaNode, parameterSchemaSpecToJsonSchema } from "@deepseek-ai/dsh-tools"
import {
  type ConnectorPermission,
  type ConnectorSubject,
  connectorToolName,
  defaultPermissionFor,
  type WorkspaceSubject,
  workspaceSubject,
} from "../../shared/connectors"
import {
  ACCOUNTS_TOOL,
  type CatalogConnector,
  type CatalogTool,
  type ConnectorCatalog,
  servesWorkspaces,
} from "../connectors/catalog"
import type { ConnectorPermissions } from "../connectors/permissions"
import type { ConnectorSettings } from "../connectors/settings"
import { accountsDescription, MAY_ASK } from "./texts"

export type WorkspaceToolRoute =
  | { readonly kind: "connector"; readonly connectorId: string; readonly tool: string }
  | { readonly kind: "accounts"; readonly connectorId: string }

export interface WorkspaceToolOffer {
  readonly name: string
  readonly description: string
  readonly parameters: JsonSchemaNode
  readonly route: WorkspaceToolRoute
}

export interface WorkspaceConnectorSurfaceDeps {
  catalog: Pick<ConnectorCatalog, "list" | "tools" | "tool" | "subscribe">
  settings: Pick<ConnectorSettings, "enabled" | "subscribe">
  permissions: Pick<ConnectorPermissions, "effective" | "subscribe">
  usableAccounts(subject: ConnectorSubject, connector: CatalogConnector): readonly string[]
  workspaces(): readonly string[]
  canWriteFiles(): boolean
  subscribeWrites(listener: () => void): () => void
  subscribeAccounts(listener: () => void): () => void
}

export interface WorkspaceConnectorSurface {
  offers(): readonly WorkspaceToolOffer[]
  route(name: string): WorkspaceToolRoute | undefined
  available(workspaceId: string, name: string): boolean
  subscribe(listener: () => void): () => void
}

const ACCOUNTS_PARAMETERS = parameterSchemaSpecToJsonSchema({})

const offered = (deps: WorkspaceConnectorSurfaceDeps) => (entry: CatalogTool) =>
  servesWorkspaces(entry.connector) && (entry.tool.files === undefined || deps.canWriteFiles())

export function createWorkspaceConnectorSurface(
  deps: WorkspaceConnectorSurfaceDeps,
): WorkspaceConnectorSurface {
  const offeredTool = offered(deps)
  const permissionsOf = (subject: WorkspaceSubject, entry: CatalogTool) => {
    const accounts = deps.usableAccounts(subject, entry.connector)
    const ids = accounts.length === 0 ? [undefined] : accounts
    return ids.flatMap((connectionId): ConnectorPermission[] => {
      const permission = deps.permissions.effective(
        subject,
        entry.connector.id,
        entry.tool.name,
        connectionId,
      )
      return permission === undefined ? [] : [permission]
    })
  }

  const mayAsk = (entry: CatalogTool) =>
    defaultPermissionFor(entry.tool.permission, "workspace") === "ask" ||
    deps.workspaces().some((workspaceId) => {
      const subject = workspaceSubject(workspaceId)
      return (
        deps.settings.enabled(subject, entry.connector.id) &&
        permissionsOf(subject, entry).includes("ask")
      )
    })

  const toolOffer = (entry: CatalogTool): WorkspaceToolOffer => ({
    name: entry.name,
    description: [
      entry.tool.description,
      `(${entry.connector.name})`,
      ...(mayAsk(entry) ? [MAY_ASK] : []),
    ].join(" "),
    parameters: entry.schema,
    route: { kind: "connector", connectorId: entry.connector.id, tool: entry.tool.name },
  })

  const accountsOffer = (connector: CatalogConnector): WorkspaceToolOffer => ({
    name: connectorToolName(connector.id, ACCOUNTS_TOOL),
    description: accountsDescription(connector),
    parameters: ACCOUNTS_PARAMETERS,
    route: { kind: "accounts", connectorId: connector.id },
  })

  const offers = (): readonly WorkspaceToolOffer[] => [
    ...deps.catalog.tools().filter(offeredTool).map(toolOffer),
    ...deps.catalog
      .list()
      .filter((connector) => servesWorkspaces(connector) && connector.connections !== undefined)
      .map(accountsOffer),
  ]

  const route = (name: string): WorkspaceToolRoute | undefined => {
    const entry = deps.catalog.tools().find((tool) => tool.name === name && offeredTool(tool))
    if (entry !== undefined) {
      return { kind: "connector", connectorId: entry.connector.id, tool: entry.tool.name }
    }
    const connector = deps.catalog
      .list()
      .find(
        (candidate) =>
          servesWorkspaces(candidate) &&
          candidate.connections !== undefined &&
          connectorToolName(candidate.id, ACCOUNTS_TOOL) === name,
      )
    return connector === undefined ? undefined : { kind: "accounts", connectorId: connector.id }
  }

  return {
    offers,
    route,
    available(workspaceId, name) {
      const found = route(name)
      if (found === undefined) return false
      const subject = workspaceSubject(workspaceId)
      if (!deps.settings.enabled(subject, found.connectorId)) return false
      if (found.kind === "accounts") return true
      const entry = deps.catalog.tool(found.connectorId, found.tool)
      return (
        entry !== undefined &&
        permissionsOf(subject, entry).some((permission) => permission !== "disallow")
      )
    },
    subscribe(listener) {
      const offs = [
        deps.catalog.subscribe(listener),
        deps.settings.subscribe(() => listener()),
        deps.permissions.subscribe(() => listener()),
        deps.subscribeWrites(listener),
        deps.subscribeAccounts(listener),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  }
}
