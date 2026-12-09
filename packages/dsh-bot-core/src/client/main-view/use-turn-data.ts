import { useSyncExternalStore } from "react"
import type { ChatTurnData, ChatTurnDataKind, UseTurnChat } from "../dsh/chat"

export function useTurnData<Kind extends ChatTurnDataKind>(
  useChat: UseTurnChat,
  turn: number,
  kind: Kind,
): readonly ChatTurnData[Kind][] {
  const source = useChat((snapshot) => snapshot.nodes.turnDataSource(turn, kind))
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
}
