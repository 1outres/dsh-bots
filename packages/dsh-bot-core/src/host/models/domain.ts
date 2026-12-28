import { z } from "zod"

export const modelChoiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile-default") }),
  z.object({
    kind: z.literal("fixed"),
    provider: z.string().min(1),
    model: z.string().min(1),
    reasoningEffort: z.string().min(1).optional(),
  }),
])

export const botModelsRecordSchema = z.object({
  roles: z.object({
    main: modelChoiceSchema.optional(),
    utility: modelChoiceSchema.optional(),
    delegates: z.array(modelChoiceSchema).optional(),
  }),
  mainPending: z.literal(true).optional(),
  fastModeAllowed: z.boolean().optional(),
  updatedAt: z.number().int().nonnegative(),
})

export type BotModelsRecord = z.infer<typeof botModelsRecordSchema>

export const MODELS_DOMAIN = {
  name: "dsh_bot_models",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    models: { valueSchema: botModelsRecordSchema },
  },
} as const
