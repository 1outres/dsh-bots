import type { ConnectorPermission, ConnectorSessions } from "../../shared/connectors"
import type {
  McpServerChange,
  McpServerDefinition,
  McpToolLoadSource,
  McpToolPermissions,
} from "../../shared/mcp-servers"
import { failureText } from "../settings/failure-text"
import type { FrameConfirmation } from "../settings-frame/flow"
import type { Translate } from "../types"
import { type CommitResult, commitWith } from "../ui"
import { connectionChangeEffect, createOf, type McpServerDraft } from "./draft"
import { McpServersError, type McpServersOperations } from "./feed"
import { mcpServerDetail } from "./pages"

export interface McpServerActionDeps {
  readonly t: Translate
  readonly servers: McpServersOperations
  origin(): string
  confirm(request: FrameConfirmation): Promise<boolean>
  back(): void
  fail(message: string | null): void
}

export interface McpServerActions {
  create(draft: McpServerDraft): Promise<string | null>
  rename(id: string, name: string): Promise<CommitResult>
  setSessions(id: string, sessions: ConnectorSessions): Promise<void>
  changeConnection(server: McpServerDefinition, change: McpServerChange): Promise<boolean>
  discover(id: string): Promise<void>
  registerClient(server: McpServerDefinition, replaces: boolean): Promise<void>
  loadTools(id: string, source: McpToolLoadSource): Promise<void>
  pin(id: string, permissions: McpToolPermissions): Promise<void>
  setDefaultPermission(id: string, mcpName: string, permission: ConnectorPermission): Promise<void>
  deleteServer(server: McpServerDefinition): Promise<void>
}

function leaveToProblem(cause: unknown): void {
  if (cause instanceof McpServersError && cause.failure.kind === "refused") return
  throw cause
}

export function mcpServerActions(deps: McpServerActionDeps): McpServerActions {
  const { t, servers } = deps
  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    deps.fail(null)
    try {
      await work()
      return true
    } catch (cause) {
      deps.fail(failureText(t, cause))
      return false
    }
  }
  return {
    async create(draft) {
      const request = createOf(draft)
      if (!(await attempt(() => servers.create(request)))) return null
      return mcpServerDetail(request.id)
    },
    rename: (id, name) =>
      commitWith(
        () => servers.update(id, { name }),
        (cause) => failureText(t, cause),
      ),
    async setSessions(id, sessions) {
      await attempt(() => servers.update(id, { sessions }))
    },
    async changeConnection(server, change) {
      const effect = connectionChangeEffect(server, change)
      if (effect === "none") return true
      const accepted = await deps.confirm({
        title: t("mcp.change.title", { name: server.name }),
        description: t(effect === "forget-accounts" ? "mcp.change.forget" : "mcp.change.reopen", {
          name: server.name,
        }),
        confirm: t("mcp.change.confirm"),
        tone: "danger",
      })
      if (!accepted) return false
      return attempt(() => servers.update(server.id, change))
    },
    async discover(id) {
      await attempt(() => servers.discover(id).catch(leaveToProblem))
    },
    async registerClient(server, replaces) {
      if (replaces) {
        const accepted = await deps.confirm({
          title: t("mcp.oauth.reregister.title", { name: server.name }),
          description: t("mcp.oauth.reregister.description"),
          confirm: t("mcp.oauth.reregister"),
          tone: "danger",
        })
        if (!accepted) return
      }
      await attempt(() => servers.registerClient(server.id, deps.origin()).catch(leaveToProblem))
    },
    async loadTools(id, source) {
      await attempt(() => servers.loadTools(id, source).catch(leaveToProblem))
    },
    async pin(id, permissions) {
      await attempt(() => servers.pin(id, permissions))
    },
    async setDefaultPermission(id, mcpName, permission) {
      await attempt(() => servers.setDefaultPermission(id, mcpName, permission))
    },
    async deleteServer(server) {
      const accepted = await deps.confirm({
        title: t("mcp.delete.title", { name: server.name }),
        description: t("mcp.delete.description"),
        confirm: t("mcp.delete.confirm"),
        tone: "danger",
      })
      if (!accepted) return
      if (await attempt(() => servers.deleteServer(server.id))) deps.back()
    },
  }
}
