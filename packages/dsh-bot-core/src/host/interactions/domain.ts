import { z } from "zod"

const answerBase = {
  sessionId: z.string().min(1),
  callId: z.string().min(1),
  at: z.number().int().nonnegative(),
}

const answerRecordSchema = z.discriminatedUnion("via", [
  z.object({ ...answerBase, via: z.literal("web") }),
  z.object({ ...answerBase, via: z.literal("main") }),
  z.object({ ...answerBase, via: z.literal("channel"), channelId: z.string().min(1) }),
])

const answersSchema = z.object({ records: z.array(answerRecordSchema) })

export type AnswerRecord = z.infer<typeof answerRecordSchema>

export type AnswerInput =
  | {
      readonly sessionId: string
      readonly callId: string
      readonly via: "web" | "main"
    }
  | {
      readonly sessionId: string
      readonly callId: string
      readonly via: "channel"
      readonly channelId: string
    }

export type StoredAnswers = z.infer<typeof answersSchema>

export const ANSWERS_DOMAIN = {
  name: "dsh_bot_answers",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    answers: { valueSchema: answersSchema },
  },
} as const
