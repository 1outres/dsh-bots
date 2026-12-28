import { CONNECTION_CALLBACK_PATH } from "@loutres/dsh-connectors/contract"
import {
  type BotMigrationView,
  emptyMigrationCounts,
  type MigrationCounts,
  type MigrationStepView,
  migrationKindOf,
} from "../../shared/migration"
import { MIGRATION_MARKER_KEY, type MigrationMarker, type MigrationStepRecord } from "./domain"
import type { MigrationDeps, MigrationRunResult } from "./engine"
import { runMigration } from "./engine"
import type { WriteTable } from "./tables"

export interface MigrationServiceDeps {
  readonly engine: MigrationDeps
  readonly steps: WriteTable<MigrationStepRecord>
  readonly marker: WriteTable<MigrationMarker>
  readonly warn: (message: string) => void
}

export interface MigrationService {
  start(): void
  retry(): void
  view(origin: string): BotMigrationView
  subscribe(listener: () => void): () => void
  dispose(): void
}

interface StoredStep {
  readonly key: string
  readonly record: MigrationStepRecord
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function redirectOf(origin: string): { callbackPath: string; redirectUri: string } {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    throw new Error("origin must be the Web UI's origin")
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== origin) {
    throw new Error("origin must be an http(s) origin without a path")
  }
  return {
    callbackPath: CONNECTION_CALLBACK_PATH,
    redirectUri: `${url.origin}${CONNECTION_CALLBACK_PATH}`,
  }
}

function countSteps(steps: readonly StoredStep[]): MigrationCounts {
  const counts = Object.fromEntries(
    Object.entries(emptyMigrationCounts()).map(([kind, value]) => [kind, { ...value }]),
  ) as Record<string, { done: number; skipped: number; waiting: number; pending: number }>
  for (const { key, record } of steps) {
    const target = counts[migrationKindOf(key)]
    if (target !== undefined) target[record.state] += 1
  }
  return counts as MigrationCounts
}

function stepViewsOf(steps: readonly StoredStep[]): readonly MigrationStepView[] {
  return [...steps]
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    .map(({ key, record }) => ({
      key,
      kind: migrationKindOf(key),
      state: record.state,
      ...(record.entryId === undefined ? {} : { entryId: record.entryId }),
      ...(record.reason === undefined ? {} : { reason: record.reason }),
      at: record.at,
    }))
}

export function createMigrationService(deps: MigrationServiceDeps): MigrationService {
  const listeners = new Set<() => void>()
  let disposed = false
  let done = false
  let running: Promise<void> | undefined
  let again = false
  let lastResult: MigrationRunResult | undefined

  const changed = () => {
    for (const listener of [...listeners]) listener()
  }

  const loop = async () => {
    do {
      again = false
      if (disposed) return
      try {
        const result = await runMigration(deps.engine, changed)
        lastResult = result
        if (result.completed) {
          done = true
          changed()
          return
        }
      } catch (error) {
        if (disposed) return
        deps.warn(`bot-core: the connector platform migration failed: ${messageOf(error)}`)
        return
      }
      changed()
    } while (again && !disposed)
  }

  const retry = () => {
    if (disposed || done) return
    if (running !== undefined) {
      again = true
      return
    }
    running = loop().finally(() => {
      running = undefined
      if (again && !disposed && !done) retry()
    })
  }

  const readSteps = (): readonly StoredStep[] =>
    [...deps.steps.entries()].map(([key, record]) => ({ key, record }))

  return {
    start() {
      retry()
    },
    retry,
    view(origin: string) {
      const oauth = redirectOf(origin)
      const steps = readSteps()
      const marker = deps.marker.get(MIGRATION_MARKER_KEY)
      return {
        done: marker !== undefined,
        version: marker?.version ?? 1,
        ...(marker === undefined ? {} : { at: marker.at }),
        steps: stepViewsOf(steps),
        counts:
          marker !== undefined
            ? marker.counts.byKind
            : lastResult !== undefined
              ? lastResult.counts
              : countSteps(steps),
        removals: marker?.counts.removals ?? lastResult?.removals ?? 0,
        heldMails: marker?.counts.heldMails ?? lastResult?.heldMails ?? 0,
        oauth,
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      disposed = true
      listeners.clear()
    },
  }
}
