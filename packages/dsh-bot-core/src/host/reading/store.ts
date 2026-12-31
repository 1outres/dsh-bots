import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { BotReadingRecord } from "./domain"
import { sameReadingRecord } from "./record"

const startRecord = (now: number): BotReadingRecord => ({
  read: { kind: "start" },
  asOf: { kind: "start" },
  revision: 0,
  manual: false,
  updatedAt: now,
})

const existingRecord = (now: number): BotReadingRecord => ({
  read: { kind: "time", at: now },
  asOf: { kind: "time", at: now },
  revision: 0,
  manual: false,
  updatedAt: now,
})

export interface ReadingStoreDeps {
  readonly readingPositions: BotTable<BotReadingRecord>
  readonly queue: WriteQueue
  now(): number
}

export interface ReadingStore {
  get(botId: string): BotReadingRecord | undefined
  adopt(botIds: Iterable<string>): Promise<void>
  create(botId: string): Promise<void>
  discard(botId: string): Promise<void>
  purge(exists: (botId: string) => boolean): Promise<void>
  save(botId: string, record: BotReadingRecord): Promise<void>
}

export function createReadingStore(deps: ReadingStoreDeps): ReadingStore {
  const { readingPositions, queue } = deps
  return {
    get: (botId) => readingPositions.get(botId),

    adopt: (botIds) =>
      queue.run(async () => {
        for (const botId of botIds) {
          if (readingPositions.get(botId) === undefined) {
            await readingPositions.put(botId, existingRecord(deps.now()))
          }
        }
      }),

    create: (botId) =>
      queue.run(async () => {
        if (readingPositions.get(botId) !== undefined) {
          throw new Error(`bot "${botId}" already has a reading record`)
        }
        await readingPositions.put(botId, startRecord(deps.now()))
      }),

    discard: (botId) =>
      queue.run(async () => {
        await readingPositions.delete(botId)
      }),

    purge: (exists) =>
      queue.run(async () => {
        for (const [botId] of [...readingPositions.entries()]) {
          if (!exists(botId)) await readingPositions.delete(botId)
        }
      }),

    save: (botId, record) =>
      queue.run(async () => {
        const current = readingPositions.get(botId)
        if (current === undefined || sameReadingRecord(current, record)) return
        await readingPositions.put(botId, record)
      }),
  }
}
