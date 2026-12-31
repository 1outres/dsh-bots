import { z } from "zod"

export type ReadingMark =
  | { readonly kind: "start" }
  | { readonly kind: "time"; readonly at: number }
  | { readonly kind: "position"; readonly sessionId: string; readonly seq: number }

export interface BotReadingRecord {
  readonly read: ReadingMark
  readonly asOf: ReadingMark
  readonly revision: number
  readonly manual: boolean
  readonly updatedAt: number
}

const id = z.string().min(1)
const at = z.number().int().nonnegative()

const markSchema = z.union([
  z.strictObject({ kind: z.literal("start") }),
  z.strictObject({ kind: z.literal("time"), at }),
  z.strictObject({
    kind: z.literal("position"),
    sessionId: id,
    seq: z.number().int(),
  }),
])

export const readingRecordSchema = z.strictObject({
  read: markSchema,
  asOf: markSchema,
  revision: z.number().int().nonnegative(),
  manual: z.boolean(),
  updatedAt: at,
}) satisfies z.ZodType<BotReadingRecord>

export const READING_DOMAIN = {
  name: "dsh_bot_reading",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    positions: { valueSchema: readingRecordSchema },
  },
} as const
