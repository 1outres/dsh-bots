import {
  type BotConnectorChange,
  parseConnectorChange,
  type WorkspaceSubject,
  workspaceSubject,
} from "../../shared/connectors"
import type {
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorToolsSnapshot,
  WorkspaceConnectorView,
} from "../../shared/workspace-connectors"
import type { ConnectorAccounts } from "../connections/accounts"
import type { ConnectionStore } from "../connections/store"
import type { RemoteCaller } from "../connectors/approvals"
import {
  type CatalogConnector,
  type ConnectorCatalog,
  servesWorkspaces,
} from "../connectors/catalog"
import { permissionChangeSchema } from "../connectors/domain"
import { descriptorOf } from "../connectors/panel"
import type { ConnectorPermissions } from "../connectors/permissions"
import type { ConnectorSettings } from "../connectors/settings"
import type { WorkspaceConnectorSurface } from "./surface"

export interface WorkspaceConnectorPanelWorkspace {
  readonly id: string
  readonly title: string
  readonly path: string
}

export interface WorkspaceConnectorPanelDeps {
  surface: Pick<WorkspaceConnectorSurface, "offers" | "subscribe">
  catalog: Pick<ConnectorCatalog, "list" | "get" | "subscribe">
  settings: Pick<ConnectorSettings, "view" | "configure" | "subscribe">
  permissions: Pick<ConnectorPermissions, "list" | "set" | "subscribe">
  accounts: Pick<ConnectorAccounts, "of" | "problem">
  store: Pick<ConnectionStore, "assign" | "subscribe">
  workspaces(): readonly WorkspaceConnectorPanelWorkspace[]
  onWorkspaces(listener: () => void): () => void
}

export interface WorkspaceConnectorPanel {
  snapshot(caller: RemoteCaller | undefined, workspaceId: unknown): WorkspaceConnectorsSnapshot
  configure(
    caller: RemoteCaller | undefined,
    workspaceId: unknown,
    connectorId: unknown,
    change: unknown,
  ): Promise<WorkspaceConnectorView>
  setPermission(
    caller: RemoteCaller | undefined,
    workspaceId: unknown,
    change: unknown,
  ): Promise<WorkspaceConnectorView>
  setGrant(
    caller: RemoteCaller | undefined,
    workspaceId: unknown,
    connectionId: unknown,
    granted: unknown,
  ): Promise<WorkspaceConnectorsSnapshot>
  subscribe(listener: () => void): () => void
  tools(caller: RemoteCaller | undefined): WorkspaceConnectorToolsSnapshot
  subscribeTools(listener: () => void): () => void
}

function requireOwner(caller: RemoteCaller | undefined): void {
  if (caller?.kind !== "owner") {
    throw new Error("only the owner of this DSH manages the connectors of Workspaces")
  }
}

const issueOf = (error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
}) => {
  const issue = error.issues[0]
  const at = issue?.path.length ? ` at ${issue.path.map(String).join(".")}` : ""
  return `${issue?.message ?? "malformed"}${at}`
}

export function createWorkspaceConnectorPanel(
  deps: WorkspaceConnectorPanelDeps,
): WorkspaceConnectorPanel {
  const requireWorkspace = (workspaceId: unknown): WorkspaceConnectorPanelWorkspace => {
    const workspace =
      typeof workspaceId === "string"
        ? deps.workspaces().find((entry) => entry.id === workspaceId)
        : undefined
    if (workspace === undefined) throw new Error(`there is no Workspace "${String(workspaceId)}"`)
    return workspace
  }
  const requireConnector = (connectorId: unknown): CatalogConnector => {
    const connector = typeof connectorId === "string" ? deps.catalog.get(connectorId) : undefined
    if (connector === undefined) {
      throw new Error(`connector "${String(connectorId)}" is not registered`)
    }
    if (!servesWorkspaces(connector)) {
      throw new Error(`${connector.name} cannot be used in Workspaces`)
    }
    return connector
  }
  const accountIds = (subject: WorkspaceSubject) => (connectorId: string) => {
    const connector = deps.catalog.get(connectorId)
    return connector === undefined
      ? undefined
      : deps.accounts.of(subject, connector).map((account) => account.connectionId)
  }
  const view = (subject: WorkspaceSubject, connector: CatalogConnector): WorkspaceConnectorView => {
    const { enabled, values } = deps.settings.view(subject, connector)
    const problem = deps.accounts.problem(subject, connector)
    return {
      connector: descriptorOf(connector, "workspace"),
      enabled,
      values,
      permissions: deps.permissions
        .list(subject, accountIds(subject))
        .filter((entry) => entry.connectorId === connector.id),
      accounts: deps.accounts.of(subject, connector),
      ...(problem === undefined ? {} : { problem }),
    }
  }
  const snapshotOf = (workspace: WorkspaceConnectorPanelWorkspace): WorkspaceConnectorsSnapshot => {
    const subject = workspaceSubject(workspace.id)
    return {
      workspaceId: workspace.id,
      title: workspace.title,
      path: workspace.path,
      connectors: deps.catalog
        .list()
        .filter(servesWorkspaces)
        .map((connector) => view(subject, connector)),
    }
  }
  return {
    snapshot(caller, workspaceId) {
      requireOwner(caller)
      return snapshotOf(requireWorkspace(workspaceId))
    },
    async configure(caller, workspaceId, connectorId, input) {
      requireOwner(caller)
      const subject = workspaceSubject(requireWorkspace(workspaceId).id)
      const connector = requireConnector(connectorId)
      const change: BotConnectorChange = parseConnectorChange(
        { settings: connector.settings ?? [], events: connector.events !== undefined },
        input,
      )
      await deps.settings.configure(subject, connector, change)
      return view(subject, connector)
    },
    async setPermission(caller, workspaceId, input) {
      requireOwner(caller)
      const subject = workspaceSubject(requireWorkspace(workspaceId).id)
      const parsed = permissionChangeSchema.safeParse(input)
      if (!parsed.success) throw new Error(`invalid permission change: ${issueOf(parsed.error)}`)
      const connector = requireConnector(parsed.data.connectorId)
      const { connectionId } = parsed.data
      if (
        connectionId !== undefined &&
        !deps.accounts
          .of(subject, connector)
          .some((account) => account.connectionId === connectionId)
      ) {
        throw new Error("that account is not assigned to this Workspace")
      }
      await deps.permissions.set(subject, parsed.data)
      return view(subject, connector)
    },
    async setGrant(caller, workspaceId, connectionId, granted) {
      requireOwner(caller)
      const workspace = requireWorkspace(workspaceId)
      if (typeof connectionId !== "string" || connectionId === "") {
        throw new Error("the connection id must be text")
      }
      if (typeof granted !== "boolean") throw new Error("granted must be true or false")
      await deps.store.assign(workspaceSubject(workspace.id), connectionId, granted)
      return snapshotOf(workspace)
    },
    tools(caller) {
      requireOwner(caller)
      return {
        tools: deps.surface
          .offers()
          .filter((offer) => offer.route.kind === "connector")
          .map((offer) => offer.name)
          .sort(),
      }
    },
    subscribeTools(listener) {
      return deps.surface.subscribe(listener)
    },
    subscribe(listener) {
      const offs = [
        deps.catalog.subscribe(listener),
        deps.settings.subscribe(() => listener()),
        deps.permissions.subscribe(() => listener()),
        deps.store.subscribe(listener),
        deps.onWorkspaces(listener),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  }
}
