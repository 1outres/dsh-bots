import type {
  BotInquiriesSnapshot,
  ChannelInquiryView,
  InquiryAnswerResult,
} from "../../shared/inquiries"
import { followStream } from "../approvals/follow"
import { createFeedHub } from "../feed-hub"
import { createStore, type Observable } from "../observable"
import type { BotInquiriesRemote, RemoteMount } from "../remote"

export type InquiriesState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready"
      readonly inquiries: readonly ChannelInquiryView[]
      readonly reconnecting: boolean
    }
  | { readonly status: "failed"; readonly message: string }

export type AnswerOutcome =
  | { readonly kind: "result"; readonly result: InquiryAnswerResult }
  | { readonly kind: "unreachable"; readonly message: string }

export interface InquiriesModel extends Observable<InquiriesState> {
  answer(inquiryId: string, choice: string): Promise<AnswerOutcome>
  dispose(): void
}

export interface InquiriesDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createInquiriesModel(deps: InquiriesDeps, botId: string): InquiriesModel {
  const state = createStore<InquiriesState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  let face: BotInquiriesRemote | undefined
  void deps.mount.then((mounted) => {
    if (disposed) return
    if (mounted.status === "failed") {
      state.set({ status: "failed", message: mounted.error })
      return
    }
    const remote = mounted.remote.botInquiries
    face = remote
    stop = followStream({
      generation: deps.generation,
      open: () => remote.watch(botId),
      item: (snapshot: BotInquiriesSnapshot) =>
        state.set({ status: "ready", inquiries: snapshot.inquiries, reconnecting: false }),
      lost(message) {
        const current = state.getSnapshot()
        if (current.status === "ready") state.set({ ...current, reconnecting: true })
        else if (message !== undefined) state.set({ status: "failed", message })
      },
    })
  })
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    async answer(inquiryId, choice) {
      if (face === undefined) return { kind: "unreachable", message: "not connected yet" }
      try {
        const result = await face.answer(botId, inquiryId, choice)
        return result.ok
          ? { kind: "result", result: result.value }
          : { kind: "unreachable", message: result.error.message ?? "the answer was refused" }
      } catch (error) {
        return { kind: "unreachable", message: messageOf(error) }
      }
    },
    dispose() {
      disposed = true
      stop?.()
    },
  }
}

export interface InquiriesFeed extends Observable<InquiriesState>, Pick<InquiriesModel, "answer"> {}

export interface InquiriesHub {
  feed(botId: string): InquiriesFeed
}

export function createInquiriesHub(open: (botId: string) => InquiriesModel): InquiriesHub {
  return createFeedHub<InquiriesState, InquiriesModel, Pick<InquiriesFeed, "answer">>({
    name: "connector inquiries",
    idle: { status: "loading" },
    open,
    extend: (followed) => ({
      answer: async (inquiryId, choice) => followed().answer(inquiryId, choice),
    }),
  })
}
