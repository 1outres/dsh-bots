import type { ObservedCatalogEntry, ObservedSession } from "./observed"

export interface SessionSubagent {
  readonly sessionId: string
  readonly parentId: string
  readonly depth: number
  readonly path?: string
  readonly name?: string
  readonly label?: string
  readonly mode: ObservedCatalogEntry["mode"]
  readonly running?: boolean
  readonly elapsedMs?: number
  readonly unreadable?: string
}

export type ObserveSession = (sessionId: string) => Promise<ObservedSession>

export interface SubagentClock {
  readonly now: number
  running(sessionId: string): boolean
}

interface Position {
  readonly entry: ObservedCatalogEntry
  readonly parentId: string
  readonly depth: number
  readonly parentPath: string | undefined
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const joinPath = (parent: string | undefined, name: string | undefined) =>
  parent === undefined || name === undefined
    ? undefined
    : parent === ""
      ? name
      : `${parent}/${name}`

function timingOf(
  sessionId: string,
  observed: ObservedSession,
  clock: SubagentClock,
): Pick<SessionSubagent, "running" | "elapsedMs"> {
  const { timing } = observed
  if (timing === undefined) return {}
  const running = clock.running(sessionId)
  const { active } = timing
  if (active === undefined) return { running, elapsedMs: timing.settledMs }
  const end = running ? clock.now : active.through
  return { running, elapsedMs: timing.settledMs + Math.max(0, end - active.since) }
}

export async function subagentsOf(
  observe: ObserveSession,
  rootId: string,
  rootCatalog: readonly ObservedCatalogEntry[],
  clock: SubagentClock,
): Promise<readonly SessionSubagent[]> {
  const toVisit = (
    catalog: readonly ObservedCatalogEntry[],
    parentId: string,
    depth: number,
    parentPath: string | undefined,
  ): Position[] => catalog.map((entry) => ({ entry, parentId, depth, parentPath })).reverse()
  const stack = toVisit(rootCatalog, rootId, 1, "")
  const visited = new Set<string>([rootId])
  const rows: SessionSubagent[] = []
  for (let position = stack.pop(); position !== undefined; position = stack.pop()) {
    const { entry, parentId, depth, parentPath } = position
    if (visited.has(entry.id)) continue
    visited.add(entry.id)
    const path = joinPath(parentPath, entry.name)
    const base: SessionSubagent = {
      sessionId: entry.id,
      parentId,
      depth,
      ...(path === undefined ? {} : { path }),
      ...(entry.name === undefined ? {} : { name: entry.name }),
      ...(entry.label === undefined ? {} : { label: entry.label }),
      mode: entry.mode,
    }
    if (entry.mode === "external") {
      rows.push(base)
      continue
    }
    let observed: ObservedSession
    try {
      observed = await observe(entry.id)
    } catch (error) {
      rows.push({ ...base, unreadable: messageOf(error) })
      continue
    }
    if (observed.catalog === undefined) {
      rows.push({
        ...base,
        ...timingOf(entry.id, observed, clock),
        unreadable: "it has no subagent catalog",
      })
      continue
    }
    rows.push({ ...base, ...timingOf(entry.id, observed, clock) })
    stack.push(...toVisit(observed.catalog, entry.id, depth + 1, path))
  }
  return rows
}

export function subagentsUnder(
  rows: readonly SessionSubagent[],
  parent: SessionSubagent,
): readonly SessionSubagent[] {
  const inside = new Set([parent.sessionId])
  const under: SessionSubagent[] = []
  for (const row of rows) {
    if (!inside.has(row.parentId)) continue
    inside.add(row.sessionId)
    under.push({ ...row, depth: row.depth - parent.depth })
  }
  return under
}

export const hasSession = (row: SessionSubagent) => row.mode !== "external"

export function subagentAt(
  rows: readonly SessionSubagent[],
  address: string,
): SessionSubagent | undefined {
  return rows.find((row) => row.path === address || row.sessionId === address)
}
