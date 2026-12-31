import type { ConnectorPanelsHub } from "../connector-panels/model"
import { createBotFilesClient } from "../files"
import { createPanelWidth, SESSION_LOG_PANEL_WIDTH } from "../files/panel-width"
import { createMainInputClient } from "../main-input/client"
import type { MainBinding } from "../main-session"
import { createMainViewClient } from "../main-view/client"
import type { MainViewFace } from "../main-view/face"
import { createTimelineImages } from "../main-view/images"
import { createTimelinesHub } from "../main-view/model"
import { createPresentedImages } from "../main-view/presented-images"
import { createSeenRequestIds } from "../main-view/seen-requests"
import type { Observable } from "../observable"
import type { ReadingFace } from "../reading/face"
import type { RemoteMount } from "../remote"
import { createElementSeats } from "../seats"
import { type BotsState, snapshotOf } from "../session-classification"
import type { ClientContext } from "../types"

export interface MainViewSources {
  readonly remote: Promise<RemoteMount>
  readonly bots: Observable<BotsState>
  readonly binding: Observable<MainBinding>
  readonly connectors: ConnectorPanelsHub
  readonly reading: ReadingFace
}

export function wireMainView(ctx: ClientContext, sources: MainViewSources): MainViewFace {
  const client = createMainViewClient(sources.remote, ctx.connection.generation)
  const input = createMainInputClient(sources.remote, ctx.connection.generation)
  const timelines = createTimelinesHub(client)
  const images = createTimelineImages(client)
  ctx.effect(() => () => images.dispose(), "bot-core: Main view images")
  const presentedImages = createPresentedImages(createBotFilesClient(sources.remote))
  ctx.effect(() => () => presentedImages.dispose(), "bot-core: Main view presented images")
  ctx.effect(() => {
    let mains = new Map<string, string>()
    const record = () => {
      const snapshot = snapshotOf(sources.bots.getSnapshot())
      if (snapshot === undefined) return
      const next = new Map(snapshot.bots.map((bot) => [bot.id, bot.mainSessionId]))
      const binding = sources.binding.getSnapshot()
      for (const [botId, mainSessionId] of next) {
        const previous = mains.get(botId)
        if (
          previous !== undefined &&
          previous !== mainSessionId &&
          binding.kind === "session" &&
          binding.sessionId === previous
        ) {
          ctx.uiWorkspace.openSession(mainSessionId)
        }
      }
      mains = next
    }
    record()
    return sources.bots.subscribe(record)
  }, "bot-core: follow a bot to its new Main")
  return {
    timelines,
    images,
    presentedImages,
    seats: createElementSeats(),
    width: createPanelWidth(SESSION_LOG_PANEL_WIDTH),
    connectors: sources.connectors,
    connectorText: (value) => ctx.locale.resolveText({ ...value }),
    reading: sources.reading,
    seenRequestIds: createSeenRequestIds(timelines),
    pending: {
      read: (botId, itemId) => input.readPending(botId, itemId),
      discard: (botId, itemId) => input.discardPending(botId, itemId),
    },
    decide: client.decide,
    sendText: (botId, text, requestId) => {
      const submission: {
        readonly requestId: string
        readonly text: string
        readonly attachments: readonly string[]
      } = { requestId, text, attachments: [] }
      return input.send(botId, submission)
    },
  }
}
