import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { AnswerInput, AnswerRecord, StoredAnswers } from "./domain"

export const KEPT_ANSWERS = 200

export interface AnsweredQuestionsDeps {
  readonly queue: WriteQueue
  storedAnswers: BotTable<StoredAnswers>
  now(): number
}

export interface AnsweredQuestions {
  record(botId: string, answer: AnswerInput): Promise<AnswerRecord>
  find(sessionId: string, callId: string): AnswerRecord | undefined
  purge(keep: (botId: string) => boolean): Promise<void>
  subscribe(listener: (answer: AnswerRecord) => void): () => void
}

export function createAnsweredQuestions(deps: AnsweredQuestionsDeps): AnsweredQuestions {
  const memory = new Map<string, readonly AnswerRecord[]>()
  for (const [botId, stored] of deps.storedAnswers.entries()) memory.set(botId, [...stored.records])
  const listeners = new Set<(answer: AnswerRecord) => void>()
  const bounded = (records: readonly AnswerRecord[]) => records.slice(-KEPT_ANSWERS)
  return {
    async record(botId, answer) {
      const at = deps.now()
      const entry: AnswerRecord =
        answer.via === "channel"
          ? {
              sessionId: answer.sessionId,
              callId: answer.callId,
              via: "channel",
              channelId: answer.channelId,
              at,
            }
          : { sessionId: answer.sessionId, callId: answer.callId, via: answer.via, at }
      const stored = await deps.queue.run(async () => {
        const kept = bounded([
          ...(memory.get(botId) ?? []).filter(
            (known) => known.sessionId !== entry.sessionId || known.callId !== entry.callId,
          ),
          entry,
        ])
        await deps.storedAnswers.put(botId, { records: [...kept] })
        memory.set(botId, kept)
        return entry
      })
      for (const listener of [...listeners]) listener(stored)
      return stored
    },
    find(sessionId, callId) {
      for (const records of memory.values()) {
        const found = records.find(
          (record) => record.sessionId === sessionId && record.callId === callId,
        )
        if (found !== undefined) return found
      }
      return undefined
    },
    purge(keep) {
      const gone = [...memory.keys()].filter((botId) => !keep(botId))
      for (const botId of gone) memory.delete(botId)
      return deps.queue.run(async () => {
        for (const botId of gone) await deps.storedAnswers.delete(botId)
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
