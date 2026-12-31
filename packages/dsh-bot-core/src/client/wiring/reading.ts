import type { SessionStatus } from "../dsh/session"
import { createStore, derive, type Observable } from "../observable"
import { createAttentionStore } from "../reading/attention"
import { createReadingClient } from "../reading/client"
import { shownCounts, totalShown } from "../reading/counts"
import type { ReadingFace } from "../reading/face"
import { createPresenceStore, hiddenBots } from "../reading/presence"
import { viewsOf } from "../reading/state"
import { watchReading } from "../reading/store"
import { createTitleKeeper, type TitlePort } from "../reading/title"
import type { RemoteMount } from "../remote"
import type { ClientContext } from "../types"

export interface ReadingSources {
  readonly remote: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

function titlePort(): TitlePort {
  const element = document.querySelector("title")
  return {
    read: () => document.title,
    write: (title) => {
      document.title = title
    },
    observe: (callback) => {
      if (element === null) return () => {}
      const observer = new MutationObserver(callback)
      observer.observe(element, { childList: true, characterData: true, subtree: true })
      return () => observer.disconnect()
    },
  }
}

export function wireReading(ctx: ClientContext, sources: ReadingSources): ReadingFace {
  const reading = watchReading(sources.remote, sources.generation)
  ctx.effect(() => () => reading.dispose(), "bot-core: reading")
  const client = createReadingClient(sources.remote, sources.generation)
  const attention = createAttentionStore(document, window)
  ctx.effect(() => () => attention.dispose(), "bot-core: reading attention")
  const presence = createPresenceStore()
  const unread = derive([reading, presence.following, attention], (state, following, current) => {
    const views = viewsOf(state)
    return shownCounts(views, hiddenBots(following, current, views))
  })
  const sessionStatus = createStore<ReadonlyMap<string, SessionStatus>>(new Map())
  ctx.inject(["uiSession:sessionStatus"], (scope) => {
    const status = scope.uiSession.sessionStatus
    if (status === undefined) return
    scope.effect(() => {
      const sync = () => sessionStatus.set(status.getSnapshot())
      sync()
      return status.subscribe(sync)
    }, "bot-core: session status")
  })
  ctx.effect(() => {
    const keeper = createTitleKeeper(titlePort())
    const report = () => keeper.setTotal(totalShown(unread.getSnapshot()))
    report()
    const off = unread.subscribe(report)
    return () => {
      off()
      keeper.dispose()
    }
  }, "bot-core: unread title")
  return {
    state: reading,
    unread,
    sessionStatus,
    attention,
    markRead: (botId) => client.markRead(botId),
    markUnread: (botId) => client.markUnread(botId),
    acknowledge: (botId, through, revision) => client.acknowledge(botId, through, revision),
    following(botId, following) {
      presence.report(botId, following)
    },
  }
}
