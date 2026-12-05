import { connectionName } from "../../shared/connections"
import {
  type ConnectorJson,
  type WorkspaceSubject,
  workspaceSubject,
} from "../../shared/connectors"
import type { ConnectorAccounts } from "../connections/accounts"
import type { CatalogTool, ConnectorCatalog } from "../connectors/catalog"
import type { ExclusiveRuns } from "../connectors/exclusive"
import { type ExecutionOutcome, runConnectorTool } from "../connectors/execution"
import type { ConnectorPermissions } from "../connectors/permissions"
import type { ConnectorRuns } from "../connectors/runs"
import { type ConnectorToolReply, doneReply } from "../connectors/texts"
import { rootSessionOf, type SessionLink } from "../session-root"
import type { WorkspaceConnectorSurface, WorkspaceToolRoute } from "./surface"
import { approvalNotYet, disallowedFor, notAvailableNow, notInWorkspace } from "./texts"

export interface WorkspaceConnectorRunnerDeps {
  session(sessionId: string): SessionLink | undefined
  workspaceOf(sessionId: string): string | undefined
  readonly maxDepth: number
  surface: Pick<WorkspaceConnectorSurface, "route" | "available">
  catalog: Pick<ConnectorCatalog, "tool" | "get">
  permissions: Pick<ConnectorPermissions, "effective">
  accounts: Pick<ConnectorAccounts, "resolve" | "list">
  runs: Pick<ConnectorRuns, "prepare">
  exclusive: ExclusiveRuns
}

export interface WorkspaceConnectorCall {
  readonly agentId: string
  readonly name: string
  readonly args: ConnectorJson
}

export interface WorkspaceConnectorRunner {
  available(agentId: string, name: string): boolean
  call(call: WorkspaceConnectorCall, signal: AbortSignal): Promise<ConnectorToolReply>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createWorkspaceConnectorRunner(
  deps: WorkspaceConnectorRunnerDeps,
): WorkspaceConnectorRunner {
  const workspaceOfAgent = (agentId: string): string | undefined => {
    const root = rootSessionOf(deps, agentId)
    return root === undefined ? undefined : deps.workspaceOf(root)
  }

  const reachable = (agentId: string, name: string) => {
    const workspaceId = workspaceOfAgent(agentId)
    if (workspaceId === undefined) throw new Error(notInWorkspace(name))
    const route = deps.surface.route(name)
    if (route === undefined || !deps.surface.available(workspaceId, name)) {
      throw new Error(notAvailableNow(name))
    }
    return { subject: workspaceSubject(workspaceId), route }
  }

  const execute = async (
    subject: WorkspaceSubject,
    entry: CatalogTool,
    call: WorkspaceConnectorCall,
    signal: AbortSignal,
  ): Promise<ConnectorToolReply> => {
    const problems = entry.check(call.args)
    if (problems.length > 0) throw new Error(`invalid arguments: ${problems.join("; ")}`)
    const account = entry.split(call.args).account
    if (account === undefined) throw new Error("invalid arguments: account is missing")
    const resolved = deps.accounts.resolve(subject, entry.connector, account)
    if (!resolved.ok) throw new Error(resolved.reason)
    const { connection } = resolved
    const permission = deps.permissions.effective(
      subject,
      entry.connector.id,
      entry.tool.name,
      connection.id,
    )
    if (permission === undefined || permission === "disallow") {
      throw new Error(disallowedFor(entry.name, connectionName(connection)))
    }
    if (permission === "ask") throw new Error(approvalNotYet(entry.name))
    const work = async (): Promise<ExecutionOutcome> => {
      const prepared = await deps.runs.prepare(subject, entry, { kind: "call" }, signal, {
        kind: "execute",
        callerSessionId: call.agentId,
        connection,
      })
      try {
        return await runConnectorTool(entry, call.args, prepared)
      } finally {
        prepared.release()
      }
    }
    const key = entry.tool.exclusive
    let outcome: ExecutionOutcome
    try {
      outcome = await (key === undefined
        ? work()
        : deps.exclusive.run(
            `${subject.workspaceId}\u0000${entry.connector.id}\u0000${key}`,
            signal,
            work,
          ))
    } catch (error) {
      throw new Error(messageOf(error))
    }
    if (!outcome.ok) throw new Error(outcome.reason)
    return doneReply(entry.name, outcome.output)
  }

  const dispatch = (
    subject: WorkspaceSubject,
    route: WorkspaceToolRoute,
    call: WorkspaceConnectorCall,
    signal: AbortSignal,
  ): Promise<ConnectorToolReply> => {
    if (route.kind === "accounts") {
      const connector = deps.catalog.get(route.connectorId)
      if (connector === undefined) throw new Error(notAvailableNow(call.name))
      return Promise.resolve(deps.accounts.list(subject, connector))
    }
    const entry = deps.catalog.tool(route.connectorId, route.tool)
    if (entry === undefined) throw new Error(notAvailableNow(call.name))
    return execute(subject, entry, call, signal)
  }

  return {
    available(agentId, name) {
      try {
        const workspaceId = workspaceOfAgent(agentId)
        return workspaceId !== undefined && deps.surface.available(workspaceId, name)
      } catch {
        return false
      }
    },
    async call(call, signal) {
      const { subject, route } = reachable(call.agentId, call.name)
      return dispatch(subject, route, call, signal)
    },
  }
}
