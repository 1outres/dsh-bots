import {
  type BotMigrationView,
  MIGRATION_STEP_KINDS,
  type MigrationStepKind,
  type MigrationStepView,
} from "../../shared/migration"

export interface MigrationKindCount {
  readonly kind: MigrationStepKind
  readonly done: number
  readonly skipped: number
  readonly waiting: number
  readonly pending: number
}

export interface MigrationReport {
  readonly view: BotMigrationView
  readonly counts: readonly MigrationKindCount[]
  readonly waiting: readonly MigrationStepView[]
  readonly skipped: readonly MigrationStepView[]
  readonly waitingCount: number
  readonly skippedCount: number
  readonly removals: number
  readonly heldMails: number
  readonly googleRedirectUri?: string
}

export interface MigrationNotice {
  readonly waiting: number
  readonly skipped: number
}

export function migrationReportOf(view: BotMigrationView): MigrationReport | undefined {
  const all = MIGRATION_STEP_KINDS.map((kind) => ({ kind, ...view.counts[kind] }))
  const counts = all.filter(
    (entry) => entry.done + entry.skipped + entry.waiting + entry.pending > 0,
  )
  const total = all.reduce(
    (sum, entry) => sum + entry.done + entry.skipped + entry.waiting + entry.pending,
    0,
  )
  if (total === 0 && view.removals === 0 && view.heldMails === 0) return undefined
  const waiting = view.steps.filter((step) => step.state === "waiting")
  const skipped = view.steps.filter((step) => step.state === "skipped")
  const waitingCount = all.reduce((sum, entry) => sum + entry.waiting, 0)
  const skippedCount = all.reduce((sum, entry) => sum + entry.skipped, 0)
  const google = view.steps.some((step) => step.key === "client:google")
  return {
    view,
    counts,
    waiting,
    skipped,
    waitingCount,
    skippedCount,
    removals: view.removals,
    heldMails: view.heldMails,
    ...(google ? { googleRedirectUri: view.oauth.redirectUri } : {}),
  }
}

export function migrationNoticeOf(view: BotMigrationView): MigrationNotice | undefined {
  const report = migrationReportOf(view)
  if (report === undefined) return undefined
  if (report.waitingCount === 0 && report.skippedCount === 0) return undefined
  return { waiting: report.waitingCount, skipped: report.skippedCount }
}
