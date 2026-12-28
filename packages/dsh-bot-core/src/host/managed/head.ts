import type { TurnProgress } from "./activity"
import type { PresentedEntry } from "./deliverables"
import type { FastModeState } from "./fast-mode"
import type { QueuedMessage, QueueSender } from "./queue"
import { durationText, figuresText, type SessionFigures } from "./stats"
import type { SessionSubagent } from "./subagents"

export interface SessionGoal {
  readonly id: string
  readonly revision: number
  readonly objective: string
  readonly phase: "active" | "paused" | "blocked" | "complete"
  readonly blockedReason?: string
  readonly rounds: number
  readonly maxRounds: number
}

export interface SessionHead {
  readonly progress?: TurnProgress
  readonly queue?: readonly QueuedMessage[]
  readonly figures?: SessionFigures
  readonly fastMode?: FastModeState
  readonly goal?: SessionGoal
  readonly subagents?: readonly SessionSubagent[]
  readonly presented: readonly PresentedEntry[]
}

const SENDERS: { readonly [Sender in QueueSender]: string } = {
  owner: "your owner",
  you: "you",
  other: "someone else",
}

function progressText(progress: TurnProgress, now: number): string {
  const at = `turn ${progress.turn}${progress.step === undefined ? "" : `, step ${progress.step}`}`
  if (progress.pending.length === 0) return `Now: ${at}.`
  const tools = progress.pending
    .map((tool) => `${tool.name} (${durationText(Math.max(0, now - tool.since))})`)
    .join(", ")
  return `Now: ${at}; tools without a result yet: ${tools}.`
}

const queueLine = (item: QueuedMessage) =>
  `- ${item.id} ${item.mode}, from ${SENDERS[item.sender]}${item.firstLine === undefined ? " (no text)" : `: ${item.firstLine}`}`

function goalText(goal: SessionGoal): string {
  const phase =
    goal.blockedReason === undefined ? goal.phase : `${goal.phase} (${goal.blockedReason})`
  return `Goal ${goal.id} (revision ${goal.revision}): ${phase}, round ${goal.rounds} of ${goal.maxRounds}: ${JSON.stringify(goal.objective)}`
}

function subagentLine(row: SessionSubagent): string {
  const indent = "  ".repeat(row.depth - 1)
  const called = row.path ?? row.sessionId
  const label = row.label === undefined ? "" : ` ${JSON.stringify(row.label)}`
  const where = row.path === undefined ? row.mode : `${row.mode}, ${row.sessionId}`
  const head = `${indent}- ${called}${label} (${where})`
  if (row.unreadable !== undefined) return `${head}: could not be read: ${row.unreadable}`
  if (row.running === undefined || row.elapsedMs === undefined) return head
  return `${head}: ${row.running ? "running" : "idle"}, ${durationText(row.elapsedMs)}`
}

const presentedLine = (file: PresentedEntry) =>
  `- ${file.id} ${file.name} at ${file.path}${file.description === undefined ? "" : `: ${file.description}`}`

export function headText(head: SessionHead, now: number): string {
  const figures = head.figures === undefined ? undefined : figuresText(head.figures)
  return [
    ...(head.progress === undefined ? [] : [progressText(head.progress, now)]),
    ...(head.queue === undefined || head.queue.length === 0
      ? []
      : ["Queue:", ...head.queue.map(queueLine)]),
    ...(figures === undefined ? [] : [figures]),
    ...(head.fastMode === undefined ? [] : [`Fast mode: ${head.fastMode}.`]),
    ...(head.goal === undefined ? [] : [goalText(head.goal)]),
    ...(head.subagents === undefined || head.subagents.length === 0
      ? []
      : [
          "Subagents (read one with subagent=<path or session id>):",
          ...head.subagents.map(subagentLine),
        ]),
    ...(head.presented.length === 0
      ? []
      : ["Presented files (fetch one with session_fetch):", ...head.presented.map(presentedLine)]),
  ].join("\n")
}
