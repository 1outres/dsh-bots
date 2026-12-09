import type { BotTurnState } from "../../channel-contract"
import type { BotInteractionKind } from "../../shared/interactions"
import type { MainNoticeDetail, MainSessionStage } from "../../shared/main-view"
import type { BotManagedAnswerer, BotManagedSession } from "../../shared/managed-sessions"
import { counted } from "../plural"

export type ManagedEnding = "owner" | "archive" | "revoked" | "workspace-removed"

export type GoalEnd =
  | { readonly phase: "complete" }
  | { readonly phase: "blocked"; readonly reason: string }

export type SessionNoticeEvent =
  | {
      readonly kind: "turn"
      readonly turn: Exclude<BotTurnState, { readonly phase: "started" }>
      readonly goal?: GoalEnd
      readonly presented?: number
    }
  | { readonly kind: "goal"; readonly goal: GoalEnd }
  | {
      readonly kind: "waiting"
      readonly interaction: BotInteractionKind
      readonly answerer: BotManagedAnswerer
    }
  | { readonly kind: "released"; readonly by: ManagedEnding }

export interface SessionNotice {
  readonly text: string
  readonly summary: string
  readonly detail: Extract<MainNoticeDetail, { readonly kind: "session" }>
}

const SUMMARY_MAX = 120

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

function subject(session: BotManagedSession): string {
  const where =
    session.target.kind === "workspace" ? `, Workspace ${session.target.workspaceId}` : ""
  return session.label === undefined
    ? `(${session.sessionId}${where})`
    : `"${oneLine(session.label)}" (${session.sessionId}${where})`
}

const WAITING_FOR: { readonly [Kind in BotInteractionKind]: string } = {
  question: "an answer to a question",
  "plan-review": "a plan review",
  approval: "an approval",
}

type TurnEvent = Extract<SessionNoticeEvent, { readonly kind: "turn" }>

function endedHow(turn: TurnEvent["turn"]): string {
  switch (turn.phase) {
    case "completed":
      return "turn completed"
    case "failed":
      return `turn failed: ${oneLine(turn.message)}`
    case "cancelled":
      return "turn cancelled"
  }
}

const presentedText = (count: number) =>
  `; presented ${counted(count, { one: "file", other: "files" })}; fetch ${count === 1 ? "it" : "them"} with session_fetch`

const READ_ON = ". Read it with session_read."

function goalText(goal: GoalEnd): string {
  switch (goal.phase) {
    case "complete":
      return "goal complete"
    case "blocked":
      return `goal blocked: ${oneLine(goal.reason).replace(/\.+$/, "")}`
  }
}

function ended(event: TurnEvent): string {
  const goal = event.goal === undefined ? "" : `; ${goalText(event.goal)}`
  const files = event.presented === undefined ? "" : presentedText(event.presented)
  const readOn = event.turn.phase === "cancelled" ? "." : READ_ON
  return `${endedHow(event.turn)}${goal}${files}${readOn}`
}

const RELEASED: { readonly [By in ManagedEnding]: string } = {
  owner: "your owner took this session back; you no longer manage it.",
  archive: "archived by your owner; you no longer manage it.",
  revoked: "your owner withdrew your access to its Workspace; you no longer manage it.",
  "workspace-removed": "its Workspace was removed from DSH; you no longer manage it.",
}

function what(event: SessionNoticeEvent): string {
  switch (event.kind) {
    case "turn":
      return ended(event)
    case "goal":
      return `${goalText(event.goal)}${READ_ON}`
    case "waiting":
      return event.answerer === "main" && event.interaction !== "approval"
        ? `waiting for ${WAITING_FOR[event.interaction]}; you answer it with session_answer (see session_read).`
        : `waiting for ${WAITING_FOR[event.interaction]}; your owner answers it in the Web UI.`
    case "released":
      return RELEASED[event.by]
  }
}

function stageOf(event: SessionNoticeEvent): MainSessionStage {
  switch (event.kind) {
    case "turn":
      return event.goal === undefined || event.turn.phase !== "completed"
        ? event.turn.phase
        : `goal-${event.goal.phase}`
    case "goal":
      return `goal-${event.goal.phase}`
    case "waiting":
      return "waiting"
    case "released":
      return "released"
  }
}

export function sessionNotice(
  session: BotManagedSession,
  event: SessionNoticeEvent,
): SessionNotice {
  const line = `${subject(session)} — ${what(event)}`
  const summary = line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line
  return {
    text: `[session] ${line}`,
    summary,
    detail: {
      kind: "session",
      ...(session.label === undefined ? {} : { label: oneLine(session.label) }),
      stage: stageOf(event),
    },
  }
}
