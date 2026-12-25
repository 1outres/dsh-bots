import type { BotView } from "../../shared/bots"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../../shared/managed-sessions"
import type { SessionListState } from "../dsh/context"
import type { PendingInteraction } from "../dsh/session"
import type { MainBinding } from "../main-session"
import { type BotsState, snapshotOf } from "../session-classification"

export interface ManagedWait {
  readonly sessionId: string
  readonly rootSessionId: string
  readonly key: string
  readonly name: string
}

export interface WaitAnnouncement {
  readonly seen: ReadonlySet<string>
  readonly text: string
}

export const NO_WAIT_ANNOUNCEMENT: WaitAnnouncement = {
  seen: new Set(),
  text: "",
}

export interface WaitPanelState {
  readonly waits: readonly ManagedWait[]
  readonly expanded: string | undefined
  readonly collapsed: boolean
}

export const EMPTY_WAIT_PANEL: WaitPanelState = {
  waits: [],
  expanded: undefined,
  collapsed: false,
}

const waitKey = (wait: { readonly sessionId: string; readonly key: string }): string =>
  `${wait.sessionId}\u0000${wait.key}`

export function waitIdentity(wait: ManagedWait): string {
  return waitKey(wait)
}

export function waitAnnouncementOf(
  previous: WaitAnnouncement,
  waits: readonly ManagedWait[],
  announce: (name: string) => string,
): WaitAnnouncement {
  if (waits.length === 0) return NO_WAIT_ANNOUNCEMENT
  const fresh = waits.filter((wait) => !previous.seen.has(waitIdentity(wait)))
  const seen = new Set(waits.map(waitIdentity))
  if (fresh.length === 0) {
    const sameSeen =
      seen.size === previous.seen.size && [...seen].every((key) => previous.seen.has(key))
    return sameSeen ? previous : { seen, text: previous.text }
  }
  return {
    seen,
    text: fresh.map((wait) => announce(wait.name)).join(" "),
  }
}

function managedRootOf(
  botId: string,
  mainSessionId: string,
  managed: BotManagedSessionsSnapshot,
  sessions: SessionListState,
  sessionId: string,
): BotManagedSession | undefined {
  const seen = new Set<string>()
  let id = sessionId
  while (!seen.has(id)) {
    seen.add(id)
    const record = managed.sessions.find((session) => session.sessionId === id)
    if (record !== undefined) {
      return record.botId === botId &&
        record.archived !== true &&
        record.sessionId !== mainSessionId
        ? record
        : undefined
    }
    const parent = sessions.byId[id]?.parentId
    if (parent === undefined) return undefined
    id = parent
  }
  return undefined
}

function textOrder(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function orderCandidates(
  candidates: readonly ManagedWait[],
  managed: BotManagedSessionsSnapshot,
  sessions: SessionListState,
): readonly ManagedWait[] {
  const rootOrder = new Map(managed.sessions.map((session, index) => [session.sessionId, index]))
  const sessionOrder = new Map(sessions.ids.map((sessionId, index) => [sessionId, index]))
  const indexOf = (order: ReadonlyMap<string, number>, id: string) =>
    order.get(id) ?? Number.MAX_SAFE_INTEGER
  return [...candidates].sort(
    (left, right) =>
      indexOf(rootOrder, left.rootSessionId) - indexOf(rootOrder, right.rootSessionId) ||
      indexOf(sessionOrder, left.sessionId) - indexOf(sessionOrder, right.sessionId) ||
      textOrder(left.sessionId, right.sessionId) ||
      textOrder(left.key, right.key),
  )
}

export function managedWaitsOf(
  botId: string,
  mainSessionId: string,
  managed: BotManagedSessionsSnapshot,
  pending: ReadonlyMap<string, PendingInteraction>,
  sessions: SessionListState,
  previous: readonly ManagedWait[],
): readonly ManagedWait[] {
  const candidates = new Map<string, ManagedWait>()
  for (const [sessionId, interaction] of pending) {
    if (sessionId === mainSessionId) continue
    const root = managedRootOf(botId, mainSessionId, managed, sessions, sessionId)
    if (root === undefined) continue
    const summary = sessions.byId[root.sessionId]
    if (summary === undefined) continue
    const wait: ManagedWait = {
      sessionId,
      rootSessionId: root.sessionId,
      key: interaction.key,
      name: root.label ?? summary.displayTitle,
    }
    candidates.set(waitKey(wait), wait)
  }
  const ordered: ManagedWait[] = []
  for (const prior of previous) {
    const key = waitKey(prior)
    const current = candidates.get(key)
    if (current === undefined) continue
    ordered.push(current)
    candidates.delete(key)
  }
  ordered.push(...orderCandidates([...candidates.values()], managed, sessions))
  return ordered
}

export function waitPanelOf(
  previous: WaitPanelState,
  waits: readonly ManagedWait[],
): WaitPanelState {
  if (waits.length === 0) return EMPTY_WAIT_PANEL
  if (previous.collapsed) {
    return { waits, expanded: undefined, collapsed: true }
  }
  if (previous.expanded === undefined) {
    return { waits, expanded: waits[0].sessionId, collapsed: false }
  }
  if (waits.some((wait) => wait.sessionId === previous.expanded)) {
    return { waits, expanded: previous.expanded, collapsed: false }
  }
  const index = previous.waits.findIndex((wait) => wait.sessionId === previous.expanded)
  const next = waits[Math.max(index, 0) % waits.length]
  return { waits, expanded: next.sessionId, collapsed: false }
}

export function clickWaitRow(previous: WaitPanelState, sessionId: string): WaitPanelState {
  if (!previous.waits.some((wait) => wait.sessionId === sessionId)) return previous
  if (previous.expanded === sessionId) {
    return { ...previous, expanded: undefined, collapsed: true }
  }
  return { ...previous, expanded: sessionId, collapsed: false }
}

export function sameWaitPanel(left: WaitPanelState, right: WaitPanelState): boolean {
  if (left === right) return true
  if (left.expanded !== right.expanded || left.collapsed !== right.collapsed) return false
  if (left.waits.length !== right.waits.length) return false
  return left.waits.every((wait, index) => {
    const other = right.waits[index]
    return (
      other !== undefined &&
      wait.sessionId === other.sessionId &&
      wait.rootSessionId === other.rootSessionId &&
      wait.key === other.key &&
      wait.name === other.name
    )
  })
}

export function currentMainBot(
  binding: MainBinding,
  bots: BotsState,
  sessionId: string,
): BotView | undefined {
  if (binding.kind !== "session" || binding.sessionId !== sessionId) return undefined
  return snapshotOf(bots)?.bots.find((bot) => bot.mainSessionId === sessionId)
}
