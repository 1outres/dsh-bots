import { z } from "zod"
import {
  MAIN_CONNECTOR_OUTCOMES,
  MAIN_PEER_STAGES,
  MAIN_SCHEDULE_STAGES,
  MAIN_SESSION_STAGES,
  type MainNoticeDetail,
} from "../../shared/main-view"

const text = z.string().min(1)

const count = z.number().int().nonnegative()

export const noticeDetailSchema: z.ZodType<MainNoticeDetail> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("schedule"), name: text, stage: z.enum(MAIN_SCHEDULE_STAGES) }),
  z.object({
    kind: z.literal("connector"),
    tool: text,
    title: z.string(),
    outcome: z.enum(MAIN_CONNECTOR_OUTCOMES),
  }),
  z.object({ kind: z.literal("connector-event"), connectors: z.array(text), count }),
  z.object({ kind: z.literal("heartbeat"), events: count, file: z.boolean() }),
  z.object({
    kind: z.literal("session"),
    label: text.optional(),
    stage: z.enum(MAIN_SESSION_STAGES),
  }),
  z.object({ kind: z.literal("space"), title: text, count }),
  z.object({ kind: z.literal("peer"), stage: z.enum(MAIN_PEER_STAGES), name: text }),
  z.object({ kind: z.literal("peer-undelivered"), count }),
  z.object({ kind: z.literal("file"), count }),
  z.object({ kind: z.literal("notes"), titles: z.array(text) }),
])

export function parseNoticeDetail(value: unknown): MainNoticeDetail | undefined {
  const parsed = noticeDetailSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
