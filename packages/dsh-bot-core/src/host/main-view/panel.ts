import type { ConnectorActionView } from "../../shared/approvals"
import {
  MAIN_TIMELINE_PAGE,
  MAIN_TIMELINE_UNREAD_PAGE,
  type MainAnswerAuthor,
  type MainPendingMessage,
  type MainRunningTurn,
  type MainTimelineCursor,
  type MainTimelineFrame,
  type MainTimelineImageData,
  type MainTimelineItem,
  type MainTimelinePage,
  type MainTimelinePosition,
  type MainUndelivered,
} from "../../shared/main-view"
import type { LoggedEvent, SessionLog } from "../conversations/history"
import type { BotMainRecord } from "../registry"
import {
  emptyFold,
  type FoldedItem,
  foldEvent,
  pendingOf,
  runningOf,
  samePending,
  sameRunning,
  type TimelineFold,
  timelineOf,
} from "./timeline"

export interface MainImageRef {
  readonly attachmentId: string
  readonly mediaType: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly name?: string
}

export interface MainActionSource {
  view(actionId: string): ConnectorActionView | undefined
  subscribe(listener: (action: ConnectorActionView) => void): () => void
}

export interface MainAnswerSource {
  author(sessionId: string, callId: string): MainAnswerAuthor | undefined
  subscribe(listener: (sessionId: string, callId: string) => void): () => void
}

export interface MainUndeliveredSource {
  unreached(botId: string, replyId: string): readonly MainUndelivered[]
  subscribe(listener: (botId: string) => void): () => void
}

export interface MainViewDeps {
  mainsOf(botId: string): readonly BotMainRecord[] | undefined
  read(sessionId: string, signal: AbortSignal): Promise<SessionLog | undefined>
  readImage(ref: MainImageRef, signal: AbortSignal): Promise<Uint8Array>
  encodeBase64(data: Uint8Array): string
  actions: MainActionSource
  answers: MainAnswerSource
  undelivered: MainUndeliveredSource
  firstUnread(botId: string): MainTimelinePosition | undefined
  subscribe(listener: () => void): () => void
  readonly signal: AbortSignal
}

export interface MainView {
  sessionEvent(sessionId: string, event: LoggedEvent): void
  watch(
    botId: string,
    cursor: MainTimelineCursor | undefined,
    signal: AbortSignal,
  ): AsyncIterable<MainTimelineFrame>
  page(botId: string, before: MainTimelineCursor, signal: AbortSignal): Promise<MainTimelinePage>
  image(
    botId: string,
    sessionId: string,
    attachmentId: string,
    signal: AbortSignal,
  ): Promise<MainTimelineImageData>
}

const END = Number.MAX_SAFE_INTEGER

function positionAtOrAfter(
  item: MainTimelinePosition,
  mark: MainTimelinePosition,
  mains: readonly BotMainRecord[],
): boolean {
  const itemIndex = mains.findIndex((main) => main.sessionId === item.sessionId)
  const markIndex = mains.findIndex((main) => main.sessionId === mark.sessionId)
  if (itemIndex === -1 || markIndex === -1) return false
  return itemIndex > markIndex || (itemIndex === markIndex && item.seq >= mark.seq)
}

type TimelineChange =
  | { readonly kind: "append" }
  | { readonly kind: "update"; readonly item: MainTimelineItem }

interface LiveTimeline {
  readonly botId: string
  fold: TimelineFold
  items: MainTimelineItem[]
  cursor: number
  pending: LoggedEvent[] | undefined
  readonly listeners: Set<(change: TimelineChange) => void>
  readonly ready: Promise<void>
  watchers: number
}

interface FormerTimeline {
  readonly botId: string
  readonly items: MainTimelineItem[]
}

const FORMER_CACHE = 4

const sameUndelivered = (
  left: readonly MainUndelivered[],
  right: readonly MainUndelivered[],
): boolean =>
  left.length === right.length &&
  left.every((entry, index) => {
    const other = right[index]
    return (
      other !== undefined &&
      entry.channel === other.channel &&
      entry.message === other.message &&
      entry.at === other.at
    )
  })

export function createMainView(deps: MainViewDeps): MainView {
  const lives = new Map<string, LiveTimeline>()
  const former = new Map<string, FormerTimeline>()
  const changedReplies = new Set<string>()

  const mainsOf = (botId: string): readonly BotMainRecord[] => {
    const mains = deps.mainsOf(botId)
    if (mains === undefined) throw new Error(`bot "${botId}" does not exist`)
    return mains
  }
  const currentOf = (botId: string) => mainsOf(botId).at(-1)?.sessionId as string

  const materialize = (botId: string, item: FoldedItem): MainTimelineItem | undefined => {
    if (item.kind === "reply") {
      return { ...item, undelivered: deps.undelivered.unreached(botId, item.id) }
    }
    if (item.kind === "approval") {
      const action = deps.actions.view(item.actionId)
      return action === undefined
        ? undefined
        : {
            kind: "approval",
            id: item.id,
            sessionId: item.sessionId,
            seq: item.seq,
            at: item.at,
            action,
          }
    }
    if (item.kind !== "answer" || item.outcome.kind !== "answered") return item
    const author = deps.answers.author(item.sessionId, item.callId)
    return author === undefined ? item : { ...item, outcome: { ...item.outcome, author } }
  }

  const materializeAll = (botId: string, items: readonly FoldedItem[]): MainTimelineItem[] =>
    items.flatMap((item) => materialize(botId, item) ?? [])

  const announced = (live: LiveTimeline, change: TimelineChange) => {
    for (const listener of [...live.listeners]) listener(change)
  }

  const apply = (live: LiveTimeline, event: LoggedEvent) => {
    if (event.seq <= live.cursor) return
    live.cursor = event.seq
    const before = live.fold
    const folded = foldEvent(before, event)
    const items = materializeAll(live.botId, folded.items)
    live.fold = folded.fold
    live.items.push(...items)
    if (
      items.length > 0 ||
      !sameRunning(runningOf(folded.fold), runningOf(before)) ||
      !samePending(pendingOf(folded.fold), pendingOf(before))
    ) {
      announced(live, { kind: "append" })
    }
  }

  const acquire = (botId: string, sessionId: string): LiveTimeline => {
    const known = lives.get(sessionId)
    if (known !== undefined) {
      known.watchers += 1
      return known
    }
    const live: LiveTimeline = {
      botId,
      fold: emptyFold(sessionId),
      items: [],
      cursor: -1,
      pending: [],
      listeners: new Set(),
      watchers: 1,
      ready: deps.read(sessionId, deps.signal).then((log) => {
        const pending = live.pending ?? []
        live.pending = undefined
        if (log !== undefined) {
          const read = timelineOf(sessionId, log)
          live.fold = read.fold
          live.items = materializeAll(botId, read.items)
          live.cursor = read.cursor
        }
        for (const event of pending) apply(live, event)
      }),
    }
    lives.set(sessionId, live)
    live.ready.catch(() => {
      if (lives.get(sessionId) === live) lives.delete(sessionId)
    })
    return live
  }

  const release = (sessionId: string, live: LiveTimeline) => {
    live.watchers -= 1
    if (live.watchers === 0 && lives.get(sessionId) === live) lives.delete(sessionId)
  }

  const itemsOf = async (
    botId: string,
    main: BotMainRecord,
    signal: AbortSignal,
  ): Promise<readonly MainTimelineItem[]> => {
    const live = lives.get(main.sessionId)
    if (live !== undefined && main.endedAt === undefined) {
      await live.ready
      return live.items
    }
    const cached = former.get(main.sessionId)
    if (cached !== undefined) return cached.items
    const log = await deps.read(main.sessionId, signal)
    const items =
      log === undefined
        ? []
        : materializeAll(botId, timelineOf(main.sessionId, log, main.endedAt).items)
    if (main.endedAt !== undefined) {
      former.set(main.sessionId, { botId, items })
      if (former.size > FORMER_CACHE) former.delete(former.keys().next().value as string)
    }
    return items
  }

  const pageOf = async (
    botId: string,
    mains: readonly BotMainRecord[],
    before: MainTimelineCursor,
    limit: number,
    signal: AbortSignal,
  ): Promise<MainTimelinePage> => {
    let index = mains.findIndex((main) => main.sessionId === before.sessionId)
    if (index === -1) throw new Error(`"${before.sessionId}" is not one of the bot's Mains`)
    let seq = before.seq
    let collected: readonly MainTimelineItem[] = []
    while (index >= 0) {
      const main = mains[index] as BotMainRecord
      const older = (await itemsOf(botId, main, signal)).filter((item) => item.seq < seq)
      const room = limit - collected.length
      const taken = room <= 0 ? [] : older.slice(-room)
      collected = [...taken, ...collected]
      if (taken.length < older.length) {
        return {
          items: collected,
          earlier: { sessionId: main.sessionId, seq: (taken[0] ?? { seq }).seq },
        }
      }
      index -= 1
      seq = END
      if (collected.length >= limit) break
    }
    const previous = mains[index]
    return previous === undefined
      ? { items: collected }
      : { items: collected, earlier: { sessionId: previous.sessionId, seq: END } }
  }

  const locateCursor = (
    mains: readonly BotMainRecord[],
    cursor: MainTimelineCursor,
  ): number | undefined => {
    if (!Number.isInteger(cursor.seq) || cursor.seq < 0) return undefined
    const index = mains.findIndex((main) => main.sessionId === cursor.sessionId)
    return index === -1 ? undefined : index
  }

  const tailOf = async (
    botId: string,
    mains: readonly BotMainRecord[],
    mainId: string,
    firstUnread: MainTimelinePosition | undefined,
    signal: AbortSignal,
  ): Promise<{
    readonly items: readonly MainTimelineItem[]
    readonly earlier?: MainTimelineCursor
  }> => {
    let collected: readonly MainTimelineItem[] = []
    let cursor: MainTimelineCursor | undefined = { sessionId: mainId, seq: END }
    let earlier: MainTimelineCursor | undefined
    let found = -1
    const limit = firstUnread === undefined ? MAIN_TIMELINE_PAGE : MAIN_TIMELINE_UNREAD_PAGE
    while (cursor !== undefined && collected.length < limit) {
      const page = await pageOf(botId, mains, cursor, MAIN_TIMELINE_PAGE, signal)
      collected = [...page.items, ...collected]
      earlier = page.earlier
      cursor = page.earlier
      if (firstUnread === undefined) {
        if (collected.length >= MAIN_TIMELINE_PAGE) break
        continue
      }
      found = collected.findIndex((item) => positionAtOrAfter(item, firstUnread, mains))
      if (collected.length >= limit) break
      if (found >= 5 && collected.length >= MAIN_TIMELINE_PAGE) break
      if (page.earlier === undefined) break
    }
    if (firstUnread === undefined || found === -1) {
      return { items: collected, ...(earlier === undefined ? {} : { earlier }) }
    }
    const start = Math.min(
      Math.max(0, found - 5),
      Math.max(0, collected.length - MAIN_TIMELINE_PAGE),
    )
    const items = collected.slice(start)
    const oldest = items[0]
    const before =
      start === 0
        ? earlier
        : oldest === undefined
          ? earlier
          : { sessionId: oldest.sessionId, seq: oldest.seq }
    return { items, ...(before === undefined ? {} : { earlier: before }) }
  }

  const itemsAfterCursor = async (
    botId: string,
    mains: readonly BotMainRecord[],
    index: number,
    cursor: MainTimelineCursor,
    current: { readonly mainId: string; readonly items: readonly MainTimelineItem[] },
    signal: AbortSignal,
  ): Promise<readonly MainTimelineItem[]> => {
    const items: MainTimelineItem[] = []
    for (let position = index; position < mains.length; position += 1) {
      const main = mains[position] as BotMainRecord
      const known =
        main.sessionId === current.mainId ? current.items : await itemsOf(botId, main, signal)
      items.push(...(position === index ? known.filter((item) => item.seq > cursor.seq) : known))
    }
    return items
  }

  const updatedAtCursor = async (
    botId: string,
    mains: readonly BotMainRecord[],
    index: number,
    cursor: MainTimelineCursor,
    current: { readonly mainId: string; readonly items: readonly MainTimelineItem[] },
    signal: AbortSignal,
  ): Promise<readonly MainTimelineItem[]> => {
    const updated: MainTimelineItem[] = []
    for (let position = 0; position <= index; position += 1) {
      const main = mains[position] as BotMainRecord
      const known =
        main.sessionId === current.mainId ? current.items : await itemsOf(botId, main, signal)
      for (const item of known) {
        if (position === index && item.seq > cursor.seq) continue
        if (item.kind === "approval" || item.kind === "answer") {
          updated.push(item)
        } else if (
          item.kind === "reply" &&
          (item.undelivered.length > 0 || changedReplies.has(item.id))
        ) {
          updated.push(item)
        }
      }
    }
    return updated
  }

  const applyAction = (action: ConnectorActionView) => {
    for (const live of lives.values()) {
      for (const [index, item] of live.items.entries()) {
        if (item.kind !== "approval" || item.action.id !== action.id) continue
        const next: MainTimelineItem = { ...item, action }
        live.items[index] = next
        announced(live, { kind: "update", item: next })
      }
    }
    for (const cached of former.values()) {
      for (const [index, item] of cached.items.entries()) {
        if (item.kind === "approval" && item.action.id === action.id)
          cached.items[index] = { ...item, action }
      }
    }
  }

  const applyAnswer = (sessionId: string, callId: string) => {
    const author = deps.answers.author(sessionId, callId)
    if (author === undefined) return
    const update = (item: MainTimelineItem): MainTimelineItem | undefined => {
      if (item.kind !== "answer" || item.callId !== callId) return undefined
      if (item.outcome.kind !== "answered" || item.outcome.author !== undefined) return undefined
      return { ...item, outcome: { ...item.outcome, author } }
    }
    const live = lives.get(sessionId)
    if (live !== undefined) {
      for (const [index, item] of live.items.entries()) {
        const next = update(item)
        if (next === undefined) continue
        live.items[index] = next
        announced(live, { kind: "update", item: next })
      }
    }
    const cached = former.get(sessionId)
    if (cached === undefined) return
    for (const [index, item] of cached.items.entries()) {
      const next = update(item)
      if (next !== undefined) cached.items[index] = next
    }
  }

  const applyUndelivered = (botId: string) => {
    const update = (item: MainTimelineItem): MainTimelineItem | undefined => {
      if (item.kind !== "reply") return undefined
      const undelivered = deps.undelivered.unreached(botId, item.id)
      return sameUndelivered(item.undelivered, undelivered) ? undefined : { ...item, undelivered }
    }
    for (const live of lives.values()) {
      if (live.botId !== botId) continue
      for (const [index, item] of live.items.entries()) {
        const next = update(item)
        if (next === undefined) continue
        live.items[index] = next
        changedReplies.add(next.id)
        announced(live, { kind: "update", item: next })
      }
    }
    for (const cached of former.values()) {
      if (cached.botId !== botId) continue
      for (const [index, item] of cached.items.entries()) {
        const next = update(item)
        if (next !== undefined) {
          cached.items[index] = next
          changedReplies.add(next.id)
        }
      }
    }
  }

  const stopActions = deps.actions.subscribe(applyAction)
  const stopAnswers = deps.answers.subscribe(applyAnswer)
  const stopUndelivered = deps.undelivered.subscribe(applyUndelivered)
  const stopListening = () => {
    stopActions()
    stopAnswers()
    stopUndelivered()
  }
  if (deps.signal.aborted) stopListening()
  else deps.signal.addEventListener("abort", stopListening, { once: true })

  const wakeups = (signal: AbortSignal) => {
    let dirty = false
    let wake: (() => void) | undefined
    const updates = new Map<string, MainTimelineItem>()
    const notify = () => {
      dirty = true
      wake?.()
    }
    const onChange = (change: TimelineChange) => {
      if (change.kind === "update") updates.set(change.item.id, change.item)
      notify()
    }
    let watched: LiveTimeline | undefined
    const offRecords = deps.subscribe(notify)
    signal.addEventListener("abort", notify)
    return {
      follow(live: LiveTimeline) {
        watched?.listeners.delete(onChange)
        watched = live
        live.listeners.add(onChange)
      },
      async next() {
        while (!dirty) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
          wake = undefined
        }
        dirty = false
      },
      drain() {
        const items = [...updates.values()]
        updates.clear()
        return items
      },
      dispose() {
        watched?.listeners.delete(onChange)
        offRecords()
        signal.removeEventListener("abort", notify)
      },
    }
  }

  return {
    sessionEvent(sessionId, event) {
      const live = lives.get(sessionId)
      if (live === undefined) return
      if (live.pending !== undefined) live.pending.push(event)
      else apply(live, event)
    },

    async *watch(botId, cursor, signal) {
      let mainId = currentOf(botId)
      let live = acquire(botId, mainId)
      const wake = wakeups(signal)
      wake.follow(live)
      try {
        await live.ready
        const mains = mainsOf(botId)
        const current = { mainId, items: live.items.slice() }
        let sent = current.items.length
        const resumeIndex = cursor === undefined ? undefined : locateCursor(mains, cursor)
        const resumed =
          cursor === undefined || resumeIndex === undefined
            ? undefined
            : {
                items: await itemsAfterCursor(botId, mains, resumeIndex, cursor, current, signal),
                updated: await updatedAtCursor(botId, mains, resumeIndex, cursor, current, signal),
              }
        let running: MainRunningTurn | undefined
        let sentPending: readonly MainPendingMessage[]
        if (resumed === undefined) {
          const firstUnread = deps.firstUnread(botId)
          const page = await tailOf(botId, mains, mainId, firstUnread, signal)
          running = runningOf(live.fold)
          sentPending = pendingOf(live.fold)
          wake.drain()
          yield {
            kind: "start",
            mainSessionId: mainId,
            items: page.items,
            ...(page.earlier === undefined ? {} : { earlier: page.earlier }),
            ...(running === undefined ? {} : { running }),
            pending: sentPending,
          }
        } else {
          running = runningOf(live.fold)
          sentPending = pendingOf(live.fold)
          yield {
            kind: "resume",
            mainSessionId: mainId,
            items: resumed.items,
            updated: resumed.updated,
            ...(running === undefined ? {} : { running }),
            pending: sentPending,
          }
        }
        while (!signal.aborted) {
          await wake.next()
          if (signal.aborted) return
          const next = deps.mainsOf(botId)?.at(-1)?.sessionId
          if (next === undefined) return
          const items = live.items.slice(sent)
          const rotated = next !== mainId
          if (rotated) {
            const previous = live
            live = acquire(botId, next)
            wake.follow(live)
            release(mainId, previous)
            mainId = next
            await live.ready
            items.push(...live.items)
          }
          sent = live.items.length
          const now = runningOf(live.fold)
          const pending = pendingOf(live.fold)
          const updated = wake.drain()
          const moved = !sameRunning(now, running) || !samePending(pending, sentPending)
          if (items.length === 0 && updated.length === 0 && !rotated && !moved) continue
          running = now
          sentPending = pending
          yield {
            kind: "next",
            mainSessionId: mainId,
            items,
            updated,
            ...(running === undefined ? {} : { running }),
            pending,
          }
        }
      } finally {
        wake.dispose()
        release(mainId, live)
      }
    },

    page: (botId, before, signal) =>
      pageOf(botId, mainsOf(botId), before, MAIN_TIMELINE_PAGE, signal),

    async image(botId, sessionId, attachmentId, signal) {
      const main = mainsOf(botId).find((known) => known.sessionId === sessionId)
      if (main === undefined) throw new Error(`"${sessionId}" is not one of the bot's Mains`)
      const known = (await itemsOf(botId, main, signal)).flatMap((item) =>
        item.kind === "person" ? item.images : [],
      )
      const live = lives.get(main.sessionId)
      const queued =
        live === undefined ? [] : pendingOf(live.fold).flatMap((message) => message.images)
      const image = [...known, ...queued].find((ref) => ref.attachmentId === attachmentId)
      if (image === undefined) throw new Error("no message of the bot's Mains holds this image")
      const data = await deps.readImage(image, signal)
      return { mediaType: image.mediaType, data: deps.encodeBase64(data) }
    },
  }
}
