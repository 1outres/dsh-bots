import type { MainRunningTurn } from "../../shared/main-view"
import type { UseTurnChat } from "../dsh/chat"
import { type LiveStep, liveStep, streamedText } from "./live-turn"
import type { ConnectorName } from "./tool-kind"
import { useTurnData } from "./use-turn-data"

export interface LiveTurn {
  readonly step: LiveStep
  readonly streaming: string | undefined
  readonly openable: boolean
}

const THINKING: LiveStep = { kind: "thinking" }

const NO_TURN = -1

export function useLiveTurn(
  useChat: UseTurnChat,
  running: MainRunningTurn | undefined,
  sessionId: string,
  connectors: readonly ConnectorName[],
): LiveTurn | undefined {
  const openable = running !== undefined && running.sessionId === sessionId
  const turn = openable ? running.turn : NO_TURN
  const partial = useChat((snapshot) => snapshot.legacy.partial)
  const calls = useChat((snapshot) => snapshot.legacy.runningCalls)
  const tools = useTurnData(useChat, turn, "tool-call")
  if (running === undefined) return undefined
  if (!openable) return { step: THINKING, streaming: undefined, openable }
  const source = { turn, partial, running: calls, tools }
  return {
    step: liveStep(source, connectors),
    streaming: running.silent ? undefined : streamedText(source),
    openable,
  }
}
