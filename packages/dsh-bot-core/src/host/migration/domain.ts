import { z } from "zod"
import { MIGRATION_STEP_STATES } from "../../shared/migration"

const time = z.number().int().nonnegative()
const count = z.number().int().nonnegative()

const textSchema = z.object({ en: z.string(), ja: z.string().optional() })

export const migrationStepSchema = z.object({
  state: z.enum(MIGRATION_STEP_STATES),
  entryId: z.string().min(1).optional(),
  reason: textSchema.optional(),
  at: time,
})

export type MigrationStepRecord = z.infer<typeof migrationStepSchema>

const kindCountsSchema = z.object({
  done: count,
  skipped: count,
  waiting: count,
  pending: count,
})

export const migrationCountsSchema = z.object({
  entry: kindCountsSchema,
  override: kindCountsSchema,
  client: kindCountsSchema,
  connection: kindCountsSchema,
  policy: kindCountsSchema,
  "bot-entry": kindCountsSchema,
  delivery: kindCountsSchema,
  inbox: kindCountsSchema,
  action: kindCountsSchema,
})

export const migrationMarkerSchema = z.object({
  version: z.literal(1),
  at: time,
  counts: z.object({
    byKind: migrationCountsSchema,
    removals: count,
    heldMails: count,
  }),
})

export type MigrationMarker = z.infer<typeof migrationMarkerSchema>

export const MIGRATION_MARKER_KEY = "done"

export const MIGRATION_DOMAIN = {
  name: "dsh_bot_platform_migration",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    steps: { valueSchema: migrationStepSchema },
    marker: { valueSchema: migrationMarkerSchema },
  },
} as const
