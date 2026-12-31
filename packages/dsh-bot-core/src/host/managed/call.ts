import type { BotManagedSession, BotManagedTarget } from "../../shared/managed-sessions"
import type { HostTrafficRefusal } from "../exits/policy"
import {
  HOST_TRAFFIC_ACTIONS,
  RUNNING_ACTIONS,
  type SessionAction,
  type SessionStartAction,
} from "./actions"
import type { WorkspaceGate, WorkspacePass, WorkspaceTarget } from "./approval"
import type { ManagedSessions } from "./sessions"
import { SessionToolError } from "./tool-args"

export interface ManagedCall {
  readonly botId: string
  readonly mainSessionId: string
  session(
    sessionId: string,
    action: SessionAction,
    check?: (session: BotManagedSession) => void | Promise<void>,
  ): Promise<BotManagedSession>
  start(target: BotManagedTarget, action: SessionStartAction): Promise<void>
}

export interface OpenedManagedCall extends ManagedCall {
  close(): void
}

export interface ManagedCallDeps {
  readonly sessions: Pick<ManagedSessions, "require">
  readonly gate: WorkspaceGate
  readonly hostTrafficRefusal: HostTrafficRefusal
}

export function usable(session: BotManagedSession): BotManagedSession {
  if (session.archived === true) {
    throw new SessionToolError(
      `session "${session.sessionId}" is archived; bring it back with session_unarchive first`,
    )
  }
  return session
}

const keyOf = (target: WorkspaceTarget): string =>
  target.kind === "session" ? `session:${target.session.sessionId}` : `new:${target.workspaceId}`

export function openManagedCall(
  deps: ManagedCallDeps,
  request: { readonly botId: string; readonly mainSessionId: string; readonly signal: AbortSignal },
): OpenedManagedCall {
  const { botId, mainSessionId, signal } = request
  const passes = new Map<string, WorkspacePass>()
  const enter = async (target: WorkspaceTarget) => {
    const key = keyOf(target)
    if (passes.has(key)) return
    passes.set(key, await deps.gate.enter({ botId, mainSessionId, target }, signal))
  }
  const requireHostTraffic = () => {
    const refused = deps.hostTrafficRefusal(botId)
    if (refused !== undefined) {
      throw new SessionToolError(`a DSH workspace session runs on the DSH Host: ${refused}`)
    }
  }
  return {
    botId,
    mainSessionId,
    async session(sessionId, action, check) {
      const session = deps.sessions.require(botId, sessionId)
      if (RUNNING_ACTIONS.has(action.kind)) usable(session)
      if (session.target.kind === "workspace" && HOST_TRAFFIC_ACTIONS.has(action.kind)) {
        requireHostTraffic()
      }
      await check?.(session)
      await enter({ kind: "session", session, action })
      return session
    },
    async start(target, action) {
      if (target.kind !== "workspace") return
      requireHostTraffic()
      await enter({ kind: "new", workspaceId: target.workspaceId, action })
    },
    close() {
      for (const pass of passes.values()) pass.release()
      passes.clear()
    },
  }
}
