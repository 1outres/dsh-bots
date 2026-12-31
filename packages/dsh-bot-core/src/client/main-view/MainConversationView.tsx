import { createContext, useCallback, useContext, useMemo } from "react"
import { createPortal } from "react-dom"
import type { BotView } from "../../shared/bots"
import type { MainTimelinePosition } from "../../shared/main-view"
import type { ConversationViewsProps } from "../dsh/conversation"
import { SLOT } from "../dsh/slots"
import { useObservable } from "../hooks"
import { readingView } from "../reading/state"
import type { Translate } from "../types"
import type { MainViewFace } from "./face"
import { MainTimeline } from "./MainTimeline"
import type { ConnectorName } from "./tool-kind"

const NO_CONNECTORS: readonly ConnectorName[] = []

export interface MainViewScope {
  readonly t: Translate
  readonly bot: BotView
  readonly sessionId: string
  readonly face: MainViewFace
  openFile(path: string): void
}

export const MainViewContext = createContext<MainViewScope | undefined>(undefined)

function useConnectorNames(face: MainViewFace, botId: string): readonly ConnectorName[] {
  const state = useObservable(face.connectors.feed(botId))
  return useMemo(
    () =>
      state.status === "ready"
        ? state.snapshot.connectors.map((connector) => ({
            id: connector.id,
            name: face.connectorText(connector.name),
          }))
        : NO_CONNECTORS,
    [state, face],
  )
}

export function MainConversationView(props: ConversationViewsProps) {
  const scope = useContext(MainViewContext)
  if (scope === undefined) throw new Error("bot-core: the Main view is drawn outside its scope")
  const seat = useObservable(scope.face.seats)[scope.sessionId]
  const connectors = useConnectorNames(scope.face, scope.bot.id)
  const reading = useObservable(scope.face.reading.state)
  const view = readingView(reading, scope.bot.id)
  const acknowledge = useCallback(
    (through: MainTimelinePosition, revision: number) =>
      scope.face.reading.acknowledge(scope.bot.id, through, revision),
    [scope.face.reading, scope.bot.id],
  )
  const reportFollowing = useCallback(
    (following: boolean) => scope.face.reading.following(scope.bot.id, following),
    [scope.face.reading, scope.bot.id],
  )
  return (
    <>
      <MainTimeline
        key={`${scope.bot.id}:${scope.sessionId}`}
        t={scope.t}
        bot={scope.bot}
        feed={scope.face.timelines.feed(scope.bot.id)}
        images={scope.face.images}
        presentedImages={scope.face.presentedImages}
        openFile={scope.openFile}
        sessionId={scope.sessionId}
        useChat={props.useChat}
        connectors={connectors}
        decide={(actionId, decision) => scope.face.decide(scope.bot.id, actionId, decision)}
        readPending={(itemId) => scope.face.pending.read(scope.bot.id, itemId)}
        discardPending={(itemId) => scope.face.pending.discard(scope.bot.id, itemId)}
        reading={view}
        attention={scope.face.reading.attention}
        acknowledge={acknowledge}
        reportFollowing={reportFollowing}
        sendText={(text, requestId) => scope.face.sendText(scope.bot.id, text, requestId)}
      />
      {seat !== undefined &&
        createPortal(props.renderSlot(SLOT.conversationSession, { view: "chat" }), seat)}
    </>
  )
}
