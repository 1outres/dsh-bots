import { createContext, useCallback, useContext, useMemo } from "react"
import { createPortal } from "react-dom"
import type { BotView } from "../../shared/bots"
import type { ConnectorsHub } from "../connectors-hub"
import type { ConversationViewsProps } from "../dsh/conversation"
import { SLOT } from "../dsh/slots"
import { useObservable } from "../hooks"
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

function useConnectorNames(hub: ConnectorsHub, botId: string): readonly ConnectorName[] {
  const state = useObservable(hub.feed(botId))
  return useMemo(
    () =>
      state.status === "ready"
        ? state.snapshot.connectors.map(({ connector }) => ({
            id: connector.id,
            name: connector.name,
          }))
        : NO_CONNECTORS,
    [state],
  )
}

export function MainConversationView(props: ConversationViewsProps) {
  const scope = useContext(MainViewContext)
  if (scope === undefined) throw new Error("bot-core: the Main view is drawn outside its scope")
  const seat = useObservable(scope.face.seats)[scope.sessionId]
  const connectors = useConnectorNames(scope.face.connectors, scope.bot.id)
  const reportUnread = useCallback(
    (count: number) => scope.face.unread.report(scope.bot.id, count),
    [scope.face.unread, scope.bot.id],
  )
  return (
    <>
      <MainTimeline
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
        reportUnread={reportUnread}
        sendText={(text, requestId) => scope.face.sendText(scope.bot.id, text, requestId)}
      />
      {seat !== undefined &&
        createPortal(props.renderSlot(SLOT.conversationSession, { view: "chat" }), seat)}
    </>
  )
}
