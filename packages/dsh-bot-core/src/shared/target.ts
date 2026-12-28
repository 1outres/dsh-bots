import type { BotSessionKind } from "./sessions"
import { BOT_SESSION_KINDS, WORKING_SESSION_KINDS } from "./sessions"

export const CONNECTOR_SESSIONS = ["main", "working", "bot"] as const

export type ConnectorSessions = (typeof CONNECTOR_SESSIONS)[number]

export const CONNECTOR_SESSION_KINDS: Readonly<
  Record<ConnectorSessions, readonly BotSessionKind[]>
> = {
  main: ["main"],
  working: WORKING_SESSION_KINDS,
  bot: BOT_SESSION_KINDS,
}

export const connectorServes = (sessions: ConnectorSessions, kind: BotSessionKind): boolean =>
  CONNECTOR_SESSION_KINDS[sessions].includes(kind)
