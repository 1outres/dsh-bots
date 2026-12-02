import type { BotManagedSession } from "../../shared/managed-sessions"
import type { OwnerApprovals } from "../interactions/owner-approval"
import { createKeyedSerial } from "../serial"
import type { PartyTurn } from "../turns/parties"
import type { SessionAction, SessionStartAction } from "./actions"
import {
  WORKSPACE_APPROVAL_NEEDED,
  WORKSPACE_APPROVAL_REJECTED,
  WORKSPACE_APPROVAL_WITHDRAWN,
  workspaceCard,
} from "./approval-texts"
import type { ApprovedTurns } from "./approved-turns"
import { UNSEEN_TURN, type WorkspaceAuthority, workspaceAuthorityOf } from "./authority"
import { SessionToolError } from "./tool-args"

export const WORKSPACE_APPROVAL_SUBJECT = "workspace_session"

export type WorkspaceTarget =
  | {
      readonly kind: "session"
      readonly session: BotManagedSession
      readonly action: SessionAction
    }
  | {
      readonly kind: "new"
      readonly workspaceId: string
      readonly action: SessionStartAction
    }

export interface WorkspaceEntry {
  readonly botId: string
  readonly mainSessionId: string
  readonly target: WorkspaceTarget
}

export interface WorkspacePass {
  release(): void
}

export type WorkspaceListing =
  | { readonly kind: "shown" }
  | { readonly kind: "hidden"; readonly reason: string }

export interface WorkspaceGate {
  enter(entry: WorkspaceEntry, signal: AbortSignal): Promise<WorkspacePass>
  listing(mainSessionId: string): WorkspaceListing
}

export interface WorkspaceGateDeps {
  turn(mainSessionId: string): PartyTurn | undefined
  readonly approvals: OwnerApprovals
  readonly approved: ApprovedTurns
  botName(botId: string): string
  workspaceTitle(botId: string, workspaceId: string): string | undefined
}

const OPEN: WorkspacePass = { release: () => {} }

type OutsiderAuthority = Extract<WorkspaceAuthority, { kind: "outsiders" }>

const workspaceOf = (target: WorkspaceTarget): string | undefined => {
  if (target.kind === "new") return target.workspaceId
  const place = target.session.target
  return place.kind === "workspace" ? place.workspaceId : undefined
}

export function createWorkspaceGate(deps: WorkspaceGateDeps): WorkspaceGate {
  const asking = createKeyedSerial<string>()

  const ask = async (
    entry: WorkspaceEntry,
    workspaceId: string,
    authority: OutsiderAuthority,
    signal: AbortSignal,
  ): Promise<WorkspacePass> => {
    const { botId, mainSessionId, target } = entry
    if (deps.approved.granted(mainSessionId, authority.turn)) return OPEN
    const card = workspaceCard({
      bot: deps.botName(botId),
      workspace: deps.workspaceTitle(botId, workspaceId) ?? workspaceId,
      ...(target.kind === "session"
        ? {
            session: {
              sessionId: target.session.sessionId,
              ...(target.session.label === undefined ? {} : { label: target.session.label }),
            },
          }
        : {}),
      action: target.action,
      outsiders: authority.outsiders,
    })
    const outcome = await deps.approvals.ask({
      place: { botId, sessionId: mainSessionId, main: true },
      ...card,
      signal,
    })
    if (outcome.kind === "rejected") throw new SessionToolError(WORKSPACE_APPROVAL_REJECTED)
    if (outcome.kind === "withdrawn" || deps.turn(mainSessionId)?.turn !== authority.turn) {
      throw new SessionToolError(WORKSPACE_APPROVAL_WITHDRAWN)
    }
    if (outcome.scope === "turn") {
      deps.approved.grant(botId, mainSessionId, authority.turn)
      return OPEN
    }
    return { release: deps.approved.hold(botId) }
  }

  return {
    async enter(entry, signal) {
      const workspaceId = workspaceOf(entry.target)
      if (workspaceId === undefined) return OPEN
      const authority = workspaceAuthorityOf(deps.turn(entry.mainSessionId))
      switch (authority.kind) {
        case "owner":
          return OPEN
        case "unseen":
          throw new SessionToolError(UNSEEN_TURN)
        case "outsiders":
          if (deps.approved.granted(entry.mainSessionId, authority.turn)) return OPEN
          return asking.run(entry.mainSessionId, () => ask(entry, workspaceId, authority, signal))
      }
    },
    listing(mainSessionId) {
      const authority = workspaceAuthorityOf(deps.turn(mainSessionId))
      switch (authority.kind) {
        case "owner":
          return { kind: "shown" }
        case "unseen":
          return { kind: "hidden", reason: `Workspace sessions are not listed: ${UNSEEN_TURN}.` }
        case "outsiders":
          return deps.approved.granted(mainSessionId, authority.turn)
            ? { kind: "shown" }
            : { kind: "hidden", reason: WORKSPACE_APPROVAL_NEEDED }
      }
    },
  }
}
