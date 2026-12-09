import type { BotSessionKind } from "../../internal"
import type { BotConnectorsBackend } from "../../service"
import { botSubject, type ConnectorJson, connectorServes } from "../../shared/connectors"
import type { ConnectorOwnTools } from "../events/tools"
import type { SessionCaller } from "../prompt/session-kind"
import type { ConnectorBroker } from "./broker"
import type { ConnectorCatalog } from "./catalog"
import { permissionChangeSchema } from "./domain"
import type { ConnectorLedger } from "./ledger"
import type { ConnectorPanel } from "./panel"
import type { ConnectorPermissions } from "./permissions"
import type { ConnectorReadinessKeeper } from "./readiness"
import type { ConnectorSettings } from "./settings"
import type { ConnectorStatuses } from "./statuses"
import { NOT_SERVED } from "./texts"
import type { ConnectorToolSurface } from "./tools"

export type ConnectorCaller = SessionCaller

export interface ConnectorsBackendDeps {
  catalog: ConnectorCatalog
  permissions: ConnectorPermissions
  settings: Pick<ConnectorSettings, "subscribe" | "forget">
  readiness: Pick<ConnectorReadinessKeeper, "subscribe">
  statuses: Pick<ConnectorStatuses, "subscribe">
  ledger: ConnectorLedger
  broker: ConnectorBroker
  surface: ConnectorToolSurface
  panel: ConnectorPanel
  own: ConnectorOwnTools
  exists(botId: string): boolean
  caller(botId: string, token: string, agentId: string): ConnectorCaller
}

const issueOf = (error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
}) => {
  const issue = error.issues[0]
  const at = issue?.path.length ? ` at ${issue.path.map(String).join(".")}` : ""
  return `${issue?.message ?? "malformed"}${at}`
}

export function createConnectorsBackend(deps: ConnectorsBackendDeps): BotConnectorsBackend {
  const requireBot = (botId: string) => {
    if (!deps.exists(botId)) throw new Error(`bot "${botId}" does not exist`)
  }
  const specOf = (botId: string, name: string) =>
    deps.surface.tools(botId).find((tool) => tool.name === name)
  const visibleTo = (botId: string, name: string, kind: BotSessionKind) => {
    const spec = specOf(botId, name)
    return spec !== undefined && connectorServes(spec.sessions, kind)
  }
  return {
    register: (connector) => deps.catalog.register(connector),
    list: () => deps.catalog.list(),
    async forget(connectorId) {
      await deps.settings.forget(connectorId)
      await deps.permissions.forget(connectorId)
      await deps.ledger.forget(connectorId)
    },
    states: (botId) => deps.panel.views(botId),
    async configure(botId, connectorId, change) {
      return deps.panel.configure(botId, connectorId, change)
    },
    retry: (botId, connectorId) => deps.panel.retry(botId, connectorId),
    onStateChange(listener) {
      const offs = [
        deps.settings.subscribe((subject) => {
          if (subject.kind === "bot") listener(subject.botId)
        }),
        deps.readiness.subscribe((botId) => listener(botId)),
        deps.permissions.subscribe((subject) => {
          if (subject.kind === "bot") listener(subject.botId)
        }),
        deps.statuses.subscribe((botId) => listener(botId)),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
    permissions(botId) {
      requireBot(botId)
      return deps.permissions.list(botSubject(botId))
    },
    async setPermission(botId, change) {
      requireBot(botId)
      const parsed = permissionChangeSchema.safeParse(change)
      if (!parsed.success) throw new Error(`invalid permission change: ${issueOf(parsed.error)}`)
      await deps.permissions.set(botSubject(botId), parsed.data)
      return deps.permissions.list(botSubject(botId))
    },
    actions(botId) {
      requireBot(botId)
      return deps.ledger.list(botId)
    },
    subscribe: (listener) => deps.ledger.subscribe(listener),
    watchTools: (botId, _token, listener) => deps.surface.watch(botId, listener),
    toolAvailable(botId, token, agentId, name) {
      const caller = deps.caller(botId, token, agentId)
      return caller.kind !== "refused" && visibleTo(botId, name, caller.kind)
    },
    async callTool(botId, token, request, signal) {
      const caller = deps.caller(botId, token, request.agentId)
      if (caller.kind === "refused") throw new Error(caller.reason)
      const spec = specOf(botId, request.name)
      const route = deps.surface.route(botId, request.name)
      if (spec === undefined || route === undefined) {
        throw new Error(`${request.name} is not available to this bot now`)
      }
      if (!connectorServes(spec.sessions, caller.kind)) {
        throw new Error(`${request.name} ${NOT_SERVED[spec.sessions]}`)
      }
      switch (route.kind) {
        case "pending-list":
          return deps.broker.pending(botId)
        case "pending-cancel": {
          const actionId = (request.args as { readonly action_id?: unknown }).action_id
          if (typeof actionId !== "string") throw new Error("action_id must be an action id")
          return deps.broker.cancel(botId, actionId)
        }
        case "accounts":
          return deps.own.accounts(botId, route.connectorId)
        case "events-list":
          return deps.own.eventsList(botId, route.connectorId, request.args)
        case "events-ack":
          return deps.own.eventsAck(botId, route.connectorId, request.args)
        case "connector":
          return deps.broker.call(
            {
              botId,
              sessionId: caller.sessionId,
              caller: caller.kind,
              connectorId: route.connectorId,
              tool: route.tool,
              args: request.args as ConnectorJson,
            },
            signal,
          )
      }
    },
  }
}
