import type { ConnectorDecision } from "../../shared/connectors"
import type {
  MainTimelineCursor,
  MainTimelineFrame,
  MainTimelineImageData,
  MainTimelinePage,
} from "../../shared/main-view"
import { type DecisionOutcome, decideThrough } from "../approvals/actions-model"
import { failureKindOf } from "../failure-kind"
import type { Observable } from "../observable"
import type { BotMainViewRemote, RemoteMount } from "../remote"
import { mountedRemote, unwrap } from "../remote-feed"
import { newRequestId } from "../request-id"
import type { StreamHandle } from "../types"

export interface MainViewClient {
  readonly generation: Observable<object | undefined>
  watch(botId: string): Promise<(cursor?: MainTimelineCursor) => StreamHandle<MainTimelineFrame>>
  page(botId: string, before: MainTimelineCursor): Promise<MainTimelinePage>
  image(botId: string, sessionId: string, attachmentId: string): Promise<MainTimelineImageData>
  decide(botId: string, actionId: string, decision: ConnectorDecision): Promise<DecisionOutcome>
}

export function createMainViewClient(
  mount: Promise<RemoteMount>,
  generation: Observable<object | undefined>,
): MainViewClient {
  const face = async (): Promise<BotMainViewRemote> => (await mountedRemote(mount)).botMainView
  const decisions = new Map<string, string>()
  return {
    generation,
    async watch(botId) {
      const remote = await face()
      return (cursor) => remote.watch(botId, cursor)
    },
    page: async (botId, before) => unwrap(await (await face()).page(botId, before)),
    image: async (botId, sessionId, attachmentId) =>
      unwrap(await (await face()).image(botId, sessionId, attachmentId)),
    async decide(botId, actionId, decision) {
      const key = `${botId}:${actionId}:${decision}`
      let requestId = decisions.get(key)
      if (requestId === undefined) {
        requestId = newRequestId()
        decisions.set(key, requestId)
      }
      try {
        const remote = (await mountedRemote(mount)).botConnectorActions
        const outcome = await decideThrough(remote, botId, actionId, decision, requestId)
        if (outcome.kind === "result" || outcome.failure === "refused") decisions.delete(key)
        return outcome
      } catch (error) {
        return { kind: "unreachable", failure: failureKindOf(error) }
      }
    },
  }
}
