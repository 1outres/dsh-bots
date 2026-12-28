import type { SessionClass } from "@loutres/dsh-connectors/contract"
import type { BotSessionKind } from "../../shared/sessions"
import { CONNECTOR_SESSION_KINDS } from "../../shared/target"

export const BOT_SESSION_CLASSES: readonly SessionClass[] = [
  {
    id: "main",
    label: { en: "Main session", ja: "Main セッション" },
    within: ["working", "bot"],
  },
  {
    id: "working",
    label: { en: "Working sessions", ja: "作業セッション" },
    within: ["bot"],
  },
  {
    id: "bot",
    label: { en: "All sessions", ja: "すべてのセッション" },
  },
]

export type BotSessionClass = "main" | "working" | "bot"

export function sessionClassOf(kind: BotSessionKind): BotSessionClass {
  if (CONNECTOR_SESSION_KINDS.main.includes(kind)) return "main"
  if (CONNECTOR_SESSION_KINDS.working.includes(kind)) return "working"
  return "bot"
}

export interface SessionClassRecords {
  isMain(botId: string, sessionId: string): boolean
  pastMain(sessionId: string): boolean
  isScheduleRun(botId: string, sessionId: string): boolean
  botOfSession(sessionId: string): string | undefined
}

export interface SessionClassLookupDeps {
  readonly records: SessionClassRecords
  readonly liveKind: (botId: string, sessionId: string) => BotSessionKind | undefined
}

function recordedSessionClassOf(
  records: SessionClassRecords,
  botId: string,
  sessionId: string,
): BotSessionClass | undefined {
  if (records.isMain(botId, sessionId)) return "main"
  if (records.isScheduleRun(botId, sessionId)) return "working"
  if (records.botOfSession(sessionId) !== botId) return undefined
  return records.pastMain(sessionId) ? "main" : "working"
}

export function sessionClassOfSession(
  deps: SessionClassLookupDeps,
  botId: string,
  sessionId: string,
): BotSessionClass | undefined {
  const recorded = recordedSessionClassOf(deps.records, botId, sessionId)
  if (recorded !== undefined) return recorded
  const kind = deps.liveKind(botId, sessionId)
  return kind === undefined ? undefined : sessionClassOf(kind)
}
