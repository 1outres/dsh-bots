import type {
  ChatAssistantStep,
  ChatPartial,
  ChatRunningCall,
  ChatToolData,
  ChatTurnData,
  ChatTurnDataKind,
  TurnChatSnapshot,
  UseTurnChat,
} from "../../src/client/dsh/chat"
import type { MainTimelineProps } from "../../src/client/main-view/MainTimeline"
import { bot, t, value } from "./client"

export interface FakeTurnChat {
  readonly partial?: ChatPartial | null
  readonly running?: readonly ChatRunningCall[]
  readonly steps?: Readonly<Record<number, readonly ChatAssistantStep[]>>
  readonly tools?: Readonly<Record<number, readonly ChatToolData[]>>
}

const EMPTY: readonly never[] = []

export function fakeChat(fake: FakeTurnChat = {}): UseTurnChat {
  const sources = new Map<string, ReturnType<typeof sourceOf>>()
  const sourceOf = (data: readonly unknown[]) => ({
    getSnapshot: () => data,
    subscribe: () => () => {},
  })
  const snapshot: TurnChatSnapshot = {
    nodes: {
      turnDataSource<Kind extends ChatTurnDataKind>(turn: number, kind: Kind) {
        const key = `${turn}:${kind}`
        const data = (kind === "tool-call" ? fake.tools?.[turn] : fake.steps?.[turn]) ?? EMPTY
        const known = sources.get(key) ?? sourceOf(data)
        sources.set(key, known)
        return known as {
          getSnapshot(): readonly ChatTurnData[Kind][]
          subscribe(listener: () => void): () => void
        }
      },
    },
    legacy: { partial: fake.partial ?? null, runningCalls: fake.running ?? EMPTY },
  }
  return (selector) => selector(snapshot)
}

export function timelineProps(
  overrides: Partial<MainTimelineProps> = {},
): Omit<MainTimelineProps, "feed"> {
  return {
    t,
    bot: bot("x", "m"),
    images: { load: () => new Promise<string>(() => {}), dispose() {} },
    presentedImages: { load: () => new Promise<string | undefined>(() => {}), dispose() {} },
    sessionId: "m",
    useChat: fakeChat(),
    connectors: [],
    decide: async () => ({ kind: "unreachable", message: "idle" }),
    openFile() {},
    ...overrides,
  }
}

export { value }
