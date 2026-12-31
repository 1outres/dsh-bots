import type { SessionStatus } from "../dsh/session"

export interface SideSession {
  readonly id: string
  readonly archived: boolean
}

export function sideUnread(status: ReadonlyMap<string, SessionStatus>, sessionId: string): boolean {
  return status.get(sessionId)?.completionUnread === true
}

export function childUnread(
  status: ReadonlyMap<string, SessionStatus>,
  sessions: readonly SideSession[],
  managed: ReadonlySet<string>,
): boolean {
  return sessions.some((row) => !row.archived && !managed.has(row.id) && sideUnread(status, row.id))
}
