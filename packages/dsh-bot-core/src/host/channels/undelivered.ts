import { z } from "zod"
import type { BotChannelOutput } from "../../channel-contract"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"

const replySchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  interrupted: z.boolean(),
})

const fileSchema = z.object({
  name: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  caption: z.string().optional(),
})

export const undeliveredOutputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reply"), reply: replySchema }),
  z.object({ kind: z.literal("file"), file: fileSchema }),
])

export type UndeliveredOutput = z.infer<typeof undeliveredOutputSchema>

export const undeliveredRecordSchema = z.object({
  botId: z.string().min(1),
  channelId: z.string().min(1),
  output: undeliveredOutputSchema,
  message: z.string().min(1),
  at: z.number().int().nonnegative(),
})

export type UndeliveredRecord = z.infer<typeof undeliveredRecordSchema>

export const UNDELIVERED_DOMAIN = {
  name: "dsh_bot_undelivered",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    records: { valueSchema: undeliveredRecordSchema },
  },
} as const

export interface UndeliveredReport {
  readonly botId: string
  readonly channelId: string
  readonly output: BotChannelOutput
  readonly message: string
  readonly at: number
}

export function storedOutputOf(output: BotChannelOutput): UndeliveredOutput | undefined {
  switch (output.kind) {
    case "reply":
      return { kind: "reply", reply: output.reply }
    case "file":
      return {
        kind: "file",
        file: {
          name: output.file.name,
          bytes: output.file.data.byteLength,
          ...(output.file.caption === undefined ? {} : { caption: output.file.caption }),
        },
      }
    default:
      return undefined
  }
}

const recordKeyOf = (botId: string, channelId: string, output: UndeliveredOutput): string =>
  `${botId}:${channelId}:${output.kind === "reply" ? `reply:${output.reply.id}` : `file:${output.file.name}`}`

interface Stored {
  readonly key: string
  readonly record: UndeliveredRecord
}

export interface UndeliveredStore {
  record(report: UndeliveredReport): Promise<void>
  list(botId: string): readonly UndeliveredRecord[]
  subscribe(listener: (botId: string) => void): () => void
  purge(alive: (botId: string) => boolean): Promise<void>
}

export interface UndeliveredStoreDeps {
  readonly queue: WriteQueue
  readonly undeliveredRecords: BotTable<UndeliveredRecord>
  readonly kept: number
}

export function createUndeliveredStore(deps: UndeliveredStoreDeps): UndeliveredStore {
  const listeners = new Set<(botId: string) => void>()
  const changed = (botId: string) => {
    for (const listener of [...listeners]) listener(botId)
  }
  const stored = (botId: string): Stored[] =>
    [...deps.undeliveredRecords.entries()]
      .filter(([, record]) => record.botId === botId)
      .map(([key, record]) => ({ key, record }))
      .sort(
        (left, right) =>
          left.record.at - right.record.at ||
          (left.key < right.key ? -1 : left.key > right.key ? 1 : 0),
      )
  return {
    record(report) {
      const output = storedOutputOf(report.output)
      if (output === undefined) return Promise.resolve()
      const key = recordKeyOf(report.botId, report.channelId, output)
      const record: UndeliveredRecord = {
        botId: report.botId,
        channelId: report.channelId,
        output,
        message: report.message,
        at: report.at,
      }
      return deps.queue.run(async () => {
        await deps.undeliveredRecords.put(key, record)
        const surplus = stored(report.botId).slice(0, -deps.kept)
        for (const entry of surplus) await deps.undeliveredRecords.delete(entry.key)
        changed(report.botId)
      })
    },
    list: (botId) => stored(botId).map((entry) => entry.record),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    purge(alive) {
      return deps.queue.run(async () => {
        const gone = new Set<string>()
        for (const [key, record] of [...deps.undeliveredRecords.entries()]) {
          if (alive(record.botId)) continue
          await deps.undeliveredRecords.delete(key)
          gone.add(record.botId)
        }
        for (const botId of gone) changed(botId)
      })
    },
  }
}
