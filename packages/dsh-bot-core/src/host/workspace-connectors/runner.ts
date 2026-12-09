import type { Agent } from "@deepseek-ai/dsh-agent"
import type { BotConnectorTrigger } from "../../connector-contract"
import { connectionName } from "../../shared/connections"
import {
  type ConnectorJson,
  type WorkspaceSubject,
  workspaceSubject,
} from "../../shared/connectors"
import type { ConnectorAccounts } from "../connections/accounts"
import type { ConnectionRecord } from "../connections/domain"
import type { CatalogTool, ConnectorCatalog } from "../connectors/catalog"
import type { ExclusiveRuns } from "../connectors/exclusive"
import { type ExecutionOutcome, runConnectorTool } from "../connectors/execution"
import type { ConnectorPermissions } from "../connectors/permissions"
import type { ConnectorRuns } from "../connectors/runs"
import { type ConnectorToolReply, doneReply } from "../connectors/texts"
import { rootSessionOf, type SessionLink } from "../session-root"
import type { WorkspaceAsk } from "./ask"
import type { WorkspaceConnectorSurface, WorkspaceToolRoute } from "./surface"
import { disallowedFor, disallowedWithoutAccount, notAvailableNow, notInWorkspace } from "./texts"

export interface WorkspaceConnectorRunnerDeps {
  session(sessionId: string): SessionLink | undefined
  workspaceOf(sessionId: string): string | undefined
  readonly maxDepth: number
  surface: Pick<WorkspaceConnectorSurface, "route" | "available">
  catalog: Pick<ConnectorCatalog, "tool" | "get">
  permissions: Pick<ConnectorPermissions, "effective">
  accounts: Pick<ConnectorAccounts, "resolve" | "list" | "pinned">
  runs: Pick<ConnectorRuns, "prepare">
  exclusive: ExclusiveRuns
  ask: WorkspaceAsk
}

export interface WorkspaceConnectorCall {
  readonly agent: Agent
  readonly name: string
  readonly callId: string
  readonly args: ConnectorJson
}

export interface WorkspaceConnectorRunner {
  available(agentId: string, name: string): boolean
  call(call: WorkspaceConnectorCall, signal: AbortSignal): Promise<ConnectorToolReply>
}

type CallPermission = "allow" | "ask"

interface PermittedCall {
  readonly connection?: ConnectionRecord
  readonly permission: CallPermission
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

  const currentEntry = (name: string): CatalogTool | undefined => {
    const route = deps.surface.route(name)
    return route?.kind === "connector"
      ? deps.catalog.tool(route.connectorId, route.tool)
      : undefined
  }

  const stillPermitted = (
    call: WorkspaceConnectorCall,
    subject: WorkspaceSubject,
    entry: CatalogTool,
    connection: ConnectionRecord | undefined,
  ): ConnectionRecord | undefined => {
    if (workspaceOfAgent(call.agent.id) !== subject.workspaceId) {
      throw new Error(notAvailableNow(call.name))
    }
    if (!deps.surface.available(subject.workspaceId, call.name)) {
      throw new Error(notAvailableNow(call.name))
    }
    if (currentEntry(call.name) !== entry) throw new Error(notAvailableNow(call.name))
    if (connection === undefined) {
      const permission = deps.permissions.effective(subject, entry.connector.id, entry.tool.name)
      if (permission === undefined || permission === "disallow") {
        throw new Error(disallowedWithoutAccount(entry.name))
      }
      return undefined
    }
    const pinned = deps.accounts.pinned(subject, entry.connector, connection.id)
    if (!pinned.ok) throw new Error(pinned.reason)
    const permission = deps.permissions.effective(
      subject,
      entry.connector.id,
      entry.tool.name,
      pinned.connection.id,
    )
    if (permission === undefined || permission === "disallow") {
      throw new Error(disallowedFor(entry.name, connectionName(pinned.connection)))
    }
    return pinned.connection
  }

  const permitted = (
    subject: WorkspaceSubject,
    entry: CatalogTool,
    call: WorkspaceConnectorCall,
  ): PermittedCall => {
    const problems = entry.check(call.args)
    if (problems.length > 0) throw new Error(`invalid arguments: ${problems.join("; ")}`)
    if (entry.connector.connections === undefined) {
      const permission = deps.permissions.effective(subject, entry.connector.id, entry.tool.name)
      if (permission === undefined || permission === "disallow") {
        throw new Error(disallowedWithoutAccount(entry.name))
      }
      return { permission }
    }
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
    return { connection, permission }
  }

  const run = async (
    subject: WorkspaceSubject,
    entry: CatalogTool,
    call: WorkspaceConnectorCall,
    trigger: BotConnectorTrigger,
    signal: AbortSignal,
    connection: ConnectionRecord | undefined,
  ): Promise<ConnectorToolReply> => {
    const work = async (): Promise<ExecutionOutcome> => {
      const prepared = await deps.runs.prepare(subject, entry, trigger, signal, {
        kind: "execute",
        callerSessionId: call.agent.id,
        ...(connection === undefined ? {} : { connection }),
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

  const execute = async (
    subject: WorkspaceSubject,
    entry: CatalogTool,
    call: WorkspaceConnectorCall,
    signal: AbortSignal,
  ): Promise<ConnectorToolReply> => {
    const first = permitted(subject, entry, call)
    if (first.permission === "allow") {
      return run(subject, entry, call, { kind: "call" }, signal, first.connection)
    }
    const decided = await deps.ask.ask({
      subject,
      entry,
      ...(first.connection === undefined ? {} : { connection: first.connection }),
      agent: call.agent,
      callId: call.callId,
      signal,
      args: call.args,
    })
    if (decided.kind === "refused") return decided.reply
    signal.throwIfAborted()
    const connection = stillPermitted(call, subject, entry, first.connection)
    return run(
      subject,
      entry,
      call,
      {
        kind: "approval",
        actionId: decided.actionId,
        approvedAt: decided.approvedAt,
        ...(decided.snapshot === undefined ? {} : { snapshot: decided.snapshot }),
      },
      signal,
      connection,
    )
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
      const { subject, route } = reachable(call.agent.id, call.name)
      return dispatch(subject, route, call, signal)
    },
  }
}
