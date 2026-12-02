import type { BotFeedbackView, FeedbackReportView, FeedbackStatus } from "../../shared/feedback"
import { followStream } from "../approvals/follow"
import { createFeedHub } from "../feed-hub"
import { createStore, type Observable } from "../observable"
import type { BotFeedbackRemote, RemoteMount } from "../remote"
import type { RemoteResult } from "../types"

export type FeedbackFailure =
  | { readonly kind: "mount"; readonly message: string }
  | { readonly kind: "connection"; readonly message: string }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "protocol"; readonly message: string }

export class FeedbackError extends Error {
  override readonly name = "FeedbackError"
  constructor(readonly failure: FeedbackFailure) {
    super(failure.message)
  }
}

export type FeedbackState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: BotFeedbackView }
  | { readonly status: "failed"; readonly failure: FeedbackFailure }

export interface FeedbackOperations {
  report(reportId: string): Promise<FeedbackReportView>
  setFeatureEnabled(enabled: boolean): Promise<BotFeedbackView>
  setEnabled(botId: string, enabled: boolean): Promise<BotFeedbackView>
  setWorkspaceEnabled(workspaceId: string, enabled: boolean): Promise<BotFeedbackView>
  setStatus(reportId: string, status: FeedbackStatus): Promise<BotFeedbackView>
  deleteReport(reportId: string): Promise<BotFeedbackView>
}

export type FeedbackFeed = Observable<FeedbackState> & FeedbackOperations

export interface FeedbackDeps {
  readonly mount: Promise<RemoteMount>
  readonly generation: Observable<object | undefined>
}

interface Followed extends Observable<FeedbackState> {
  dispose(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function feedbackOf(mount: Promise<RemoteMount>): Promise<BotFeedbackRemote> {
  const mounted = await mount
  if (mounted.status === "failed") {
    throw new FeedbackError({ kind: "mount", message: mounted.error })
  }
  return mounted.remote.botFeedback
}

async function call<T>(
  mount: Promise<RemoteMount>,
  run: (feedback: BotFeedbackRemote) => Promise<RemoteResult<T>>,
): Promise<T> {
  const feedback = await feedbackOf(mount)
  let result: RemoteResult<T>
  try {
    result = await run(feedback)
  } catch (error) {
    throw new FeedbackError({ kind: "connection", message: messageOf(error) })
  }
  if (result.ok) return result.value
  const { message } = result.error
  throw new FeedbackError(
    message === undefined
      ? { kind: "protocol", message: "a refusal without a message" }
      : { kind: "refused", message },
  )
}

function follow(deps: FeedbackDeps): Followed {
  const state = createStore<FeedbackState>({ status: "loading" })
  let disposed = false
  let stop: (() => void) | undefined
  void feedbackOf(deps.mount).then(
    (feedback) => {
      if (disposed) return
      stop = followStream<BotFeedbackView>({
        generation: deps.generation,
        open: () => feedback.watch(),
        item: (view) => state.set({ status: "ready", view }),
        lost(message) {
          if (state.getSnapshot().status === "ready" || message === undefined) return
          state.set({ status: "failed", failure: { kind: "connection", message } })
        },
      })
    },
    (error: unknown) => {
      if (disposed) return
      state.set({
        status: "failed",
        failure:
          error instanceof FeedbackError
            ? error.failure
            : { kind: "connection", message: messageOf(error) },
      })
    },
  )
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    dispose() {
      disposed = true
      stop?.()
    },
  }
}

export function createFeedbackFeed(deps: FeedbackDeps): FeedbackFeed {
  const hub = createFeedHub<FeedbackState, Followed, FeedbackOperations>({
    name: "bot feedback",
    idle: { status: "loading" },
    open: () => follow(deps),
    extend: () => ({
      report: (reportId) => call(deps.mount, (feedback) => feedback.report(reportId)),
      setFeatureEnabled: (enabled) =>
        call(deps.mount, (feedback) => feedback.setFeatureEnabled(enabled)),
      setEnabled: (botId, enabled) =>
        call(deps.mount, (feedback) => feedback.setEnabled(botId, enabled)),
      setWorkspaceEnabled: (workspaceId, enabled) =>
        call(deps.mount, (feedback) => feedback.setWorkspaceEnabled(workspaceId, enabled)),
      setStatus: (reportId, status) =>
        call(deps.mount, (feedback) => feedback.setStatus(reportId, status)),
      deleteReport: (reportId) => call(deps.mount, (feedback) => feedback.deleteReport(reportId)),
    }),
  })
  return hub.feed("all")
}
