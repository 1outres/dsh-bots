import type { MainNoticeDetail } from "../../shared/main-view"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import {
  MANAGED_SESSION_TOPICS,
  type NoticeRecord,
  type NoticeSpace,
  type NoticeTopic,
  PEER_ORIGIN_TOPICS,
} from "./domain"

export interface NoticeOutboxDeps {
  readonly queue: WriteQueue
  notices: BotTable<NoticeRecord>
  shield(botId: string, notice: NoticeContent): Promise<NoticeContent>
  newId(): string
  now(): number
}

export interface NoticeEntry extends NoticeRecord {
  readonly id: string
}

export interface NoticeContent {
  readonly text: string
  readonly summary: string
  readonly detail?: MainNoticeDetail
}

export interface PeerNoticeOrigin {
  readonly peerMessages: readonly string[]
}

export interface SpaceNoticeOrigin {
  readonly space: NoticeSpace
}

export type NoticeOrigin = PeerNoticeOrigin | SpaceNoticeOrigin

export interface NoticeOptions {
  readonly origin?: NoticeOrigin
  readonly managedSession?: string
}

export interface NoticeOutbox {
  enqueue(
    botId: string,
    topic: NoticeTopic,
    notice: NoticeContent,
    options?: NoticeOptions,
  ): Promise<NoticeEntry>
  enqueueIf(
    keep: () => boolean,
    botId: string,
    topic: NoticeTopic,
    notice: NoticeContent,
    options?: NoticeOptions,
  ): Promise<NoticeEntry | undefined>
  pending(botId: string): readonly NoticeEntry[]
  bots(): readonly string[]
  entry(noticeId: string): NoticeEntry | undefined
  byMessage(messageId: string): NoticeEntry | undefined
  delivered(noticeId: string): Promise<void>
  withdraw(noticeId: string): Promise<boolean>
  purge(keep: (botId: string) => boolean): Promise<void>
  subscribe(listener: (botId: string) => void): () => void
  onDelivered(listener: (entry: NoticeEntry) => void): () => void
}

function originProblem(topic: NoticeTopic, origin: NoticeOrigin | undefined): string | undefined {
  if (topic === "space") {
    return origin !== undefined && "space" in origin
      ? undefined
      : 'a "space" notice carries the Space it comes from'
  }
  if (origin !== undefined && "space" in origin) return `a "${topic}" notice comes from no Space`
  if (origin !== undefined && !PEER_ORIGIN_TOPICS.includes(topic)) {
    return `a "${topic}" notice carries no peer messages`
  }
  if (topic === "peer" && origin?.peerMessages.length !== 1) {
    return 'a "peer" notice carries exactly the peer message it delivers'
  }
  return undefined
}

function managedSessionProblem(
  topic: NoticeTopic,
  managedSession: string | undefined,
): string | undefined {
  if (!MANAGED_SESSION_TOPICS.includes(topic)) {
    return managedSession === undefined
      ? undefined
      : `a "${topic}" notice is about no managed session`
  }
  return managedSession === undefined
    ? `a "${topic}" notice carries the session it is about`
    : undefined
}

const optionsProblem = (
  topic: NoticeTopic,
  options: NoticeOptions | undefined,
): string | undefined =>
  originProblem(topic, options?.origin) ?? managedSessionProblem(topic, options?.managedSession)

const originFields = (origin: NoticeOrigin | undefined): Partial<NoticeRecord> => {
  if (origin === undefined) return {}
  return "space" in origin
    ? { space: { ...origin.space } }
    : { peerMessages: [...origin.peerMessages] }
}

const optionsFields = (options: NoticeOptions | undefined): Partial<NoticeRecord> => ({
  ...originFields(options?.origin),
  ...(options?.managedSession === undefined ? {} : { managedSession: options.managedSession }),
})

export function createNoticeOutbox(deps: NoticeOutboxDeps): NoticeOutbox {
  const memory = new Map<string, NoticeEntry>()
  for (const [id, record] of deps.notices.entries()) memory.set(id, { ...record, id })
  const listeners = new Set<(botId: string) => void>()
  const deliveredListeners = new Set<(entry: NoticeEntry) => void>()
  const ordered = (entries: Iterable<NoticeEntry>) =>
    [...entries].sort((a, b) => a.createdAt - b.createdAt)
  const take = (noticeId: string): NoticeEntry | undefined => {
    const entry = memory.get(noticeId)
    if (entry !== undefined) memory.delete(noticeId)
    return entry
  }
  const announce = (botId: string, entry: NoticeEntry): NoticeEntry => {
    for (const listener of [...listeners]) listener(botId)
    return entry
  }
  const prepare = async (
    botId: string,
    topic: NoticeTopic,
    notice: NoticeContent,
    options: NoticeOptions | undefined,
  ): Promise<{ readonly id: string; readonly record: NoticeRecord }> => {
    const problem = optionsProblem(topic, options)
    if (problem !== undefined) throw new Error(`bot-core: ${problem}`)
    const shielded = await deps.shield(botId, notice)
    return {
      id: deps.newId(),
      record: {
        botId,
        topic,
        messageId: deps.newId(),
        text: shielded.text,
        summary: shielded.summary,
        ...(shielded.detail === undefined ? {} : { detail: shielded.detail }),
        ...optionsFields(options),
        createdAt: deps.now(),
      },
    }
  }
  const commit = (botId: string, id: string, record: NoticeRecord): Promise<NoticeEntry> =>
    deps.queue
      .run(async () => {
        const entry = { ...record, id }
        await deps.notices.put(id, record)
        memory.set(id, entry)
        return entry
      })
      .then((entry) => announce(botId, entry))
  const commitIf = async (
    botId: string,
    id: string,
    record: NoticeRecord,
    keep: () => boolean,
  ): Promise<NoticeEntry | undefined> => {
    const entry = await deps.queue.run(async () => {
      if (!keep()) return undefined
      await deps.notices.put(id, record)
      if (!keep()) {
        await deps.notices.delete(id)
        return undefined
      }
      const stored = { ...record, id }
      memory.set(id, stored)
      return stored
    })
    return entry === undefined ? undefined : announce(botId, entry)
  }

  return {
    async enqueue(botId, topic, notice, options) {
      const prepared = await prepare(botId, topic, notice, options)
      return commit(botId, prepared.id, prepared.record)
    },
    async enqueueIf(keep, botId, topic, notice, options) {
      const prepared = await prepare(botId, topic, notice, options)
      return commitIf(botId, prepared.id, prepared.record, keep)
    },
    pending: (botId) => ordered([...memory.values()].filter((entry) => entry.botId === botId)),
    bots: () => [...new Set([...memory.values()].map((entry) => entry.botId))],
    entry: (noticeId) => memory.get(noticeId),
    byMessage: (messageId) => [...memory.values()].find((entry) => entry.messageId === messageId),
    async delivered(noticeId) {
      const entry = take(noticeId)
      if (entry === undefined) return
      await deps.queue.run(() => deps.notices.delete(noticeId))
      for (const listener of [...deliveredListeners]) listener(entry)
    },
    async withdraw(noticeId) {
      if (take(noticeId) === undefined) return false
      await deps.queue.run(() => deps.notices.delete(noticeId))
      return true
    },
    async purge(keep) {
      const gone = [...memory.values()].filter((entry) => !keep(entry.botId))
      for (const entry of gone) memory.delete(entry.id)
      await deps.queue.run(async () => {
        for (const entry of gone) await deps.notices.delete(entry.id)
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    onDelivered(listener) {
      deliveredListeners.add(listener)
      return () => {
        deliveredListeners.delete(listener)
      }
    },
  }
}
