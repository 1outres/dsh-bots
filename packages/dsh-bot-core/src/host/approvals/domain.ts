import { z } from "zod"
import { CONNECTOR_DECISIONS } from "../../shared/approvals"

const time = z.number().int().nonnegative()

const originSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("web") }),
  z.strictObject({
    kind: z.literal("channel"),
    channelId: z.string().min(1),
    channelName: z.string().min(1),
    person: z.string().min(1),
  }),
])

export const decisionInputSchema = z.enum(CONNECTOR_DECISIONS)

const decisionSchema = z.object({
  decision: decisionInputSchema,
  origin: originSchema,
  at: time,
})

const statusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("pending") }),
  z.object({ state: z.literal("approved"), decision: decisionSchema }),
  z.object({ state: z.literal("executing"), decision: decisionSchema, startedAt: time }),
  z.object({
    state: z.literal("succeeded"),
    decision: decisionSchema,
    startedAt: time,
    finishedAt: time,
    result: z.json(),
    text: z.string().optional(),
  }),
  z.object({
    state: z.literal("failed"),
    decision: decisionSchema,
    startedAt: time.optional(),
    finishedAt: time,
    reason: z.string(),
  }),
  z.object({
    state: z.literal("interrupted"),
    decision: decisionSchema,
    startedAt: time,
    finishedAt: time,
  }),
  z.object({ state: z.literal("rejected"), decision: decisionSchema }),
  z.object({ state: z.literal("expired"), finishedAt: time }),
  z.object({ state: z.literal("cancelled"), finishedAt: time }),
  z.object({ state: z.literal("dropped"), finishedAt: time, reason: z.string() }),
])

const previewSchema = z.object({
  title: z.string(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  body: z.string().optional(),
})

export const approvalActionSchema = z.object({
  id: z.string().min(1),
  botId: z.string().min(1),
  connectorId: z.string().min(1),
  tool: z.string().min(1),
  args: z.json(),
  preview: previewSchema,
  snapshot: z.json().optional(),
  connectionId: z.string().min(1).optional(),
  entryId: z.string().min(1).optional(),
  token: z.object({ value: z.string().min(1) }).optional(),
  sessionId: z.string().min(1),
  createdAt: time,
  expiresAt: time,
  status: statusSchema,
})

export const APPROVALS_DOMAIN = {
  name: "dsh_bot_approvals",
  version: 2,
  compatibleVersions: [1],
  invalidRecords: "backup-and-skip",
  tables: {
    actions: { valueSchema: approvalActionSchema },
  },
} as const
