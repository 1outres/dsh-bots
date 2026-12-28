import type {
  BotActivity,
  BotAttachmentCapability,
  BotDeliveryMode,
  BotDeliveryResult,
} from "../../channel-contract"
import type { PresetAvailability } from "../preset/availability"
import type { ComposedPrompt, InboundContent, PromptPart } from "./inbound"
import type { MainMessageOrigin, MainOrigins } from "./origins"

export interface MainInputSource {
  readonly id: string
  readonly attachments: BotAttachmentCapability | undefined
}

export interface MainDeliveryDeps {
  activityOf(sessionId: string): BotActivity
  busyMode(botId: string): BotDeliveryMode
  compose(
    request: {
      readonly botId: string
      readonly source: MainInputSource
      readonly content: InboundContent
      readonly header: string | undefined
    },
    signal: AbortSignal,
  ): Promise<ComposedPrompt>
  prompt(
    request: {
      botId: string
      sessionId: string
      content: readonly PromptPart[]
      mode: BotDeliveryMode
      requestId: string
    },
    signal: AbortSignal,
  ): Promise<void>
  newRequestId(): string
  origins: Pick<MainOrigins, "remember" | "forget">
  admit<T>(botId: string, work: (sessionId: string | undefined) => Promise<T>): Promise<T>
  shield(botId: string, sessionId: string, content: InboundContent): Promise<InboundContent>
  preset(botId: string): PresetAvailability
}

export interface MainDeliveryRequest {
  readonly botId: string
  readonly source: MainInputSource
  readonly header: string | undefined
  readonly content: InboundContent
  readonly origin: MainMessageOrigin
  readonly requestId?: string
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const CLOSED = "The connection is closing."

const closed = (): BotDeliveryResult => ({
  delivered: false,
  failure: { code: "closed", message: CLOSED, values: {} },
})

function presetRefusal(availability: PresetAvailability): BotDeliveryResult | undefined {
  switch (availability.kind) {
    case "ready":
      return undefined
    case "updating":
      return {
        delivered: false,
        failure: {
          code: "vm-updating",
          message: "The bot's VM is being updated. Send the message again when it is done.",
          values: {},
        },
      }
    case "unavailable":
      return {
        delivered: false,
        failure: {
          code: "preset-unavailable",
          message: `The bot's Agent preset is not ready: ${availability.problem}`,
          values: { problem: availability.problem },
        },
      }
  }
}

export function deliverToMain(
  deps: MainDeliveryDeps,
  request: MainDeliveryRequest,
  signal: AbortSignal,
): Promise<BotDeliveryResult> {
  const { botId, source, header } = request
  if (signal.aborted) return Promise.resolve(closed())
  const presetRefusalNow = () => presetRefusal(deps.preset(botId))
  const refusal = presetRefusalNow()
  if (refusal !== undefined) return Promise.resolve(refusal)
  return deps.admit(botId, async (sessionId): Promise<BotDeliveryResult> => {
    if (signal.aborted) return closed()
    if (sessionId === undefined) {
      return {
        delivered: false,
        failure: {
          code: "no-main-session",
          message: "The bot has no Main session yet.",
          values: {},
        },
      }
    }
    const waited = presetRefusalNow()
    if (waited !== undefined) return waited
    const content = await deps.shield(botId, sessionId, request.content)
    let composed: ComposedPrompt
    try {
      composed = await deps.compose({ botId, source, content, header }, signal)
    } catch (error) {
      if (signal.aborted) return closed()
      const lost = presetRefusalNow()
      if (lost !== undefined) return lost
      throw error
    }
    if (!composed.ok) return { delivered: false, failure: composed.failure }
    const lost = presetRefusalNow()
    if (lost !== undefined) return lost
    const mode: BotDeliveryMode =
      deps.activityOf(sessionId) === "running" ? deps.busyMode(botId) : "queue"
    const requestId = request.requestId ?? deps.newRequestId()
    deps.origins.remember(botId, requestId, request.origin)
    try {
      await deps.prompt({ botId, sessionId, content: composed.content, mode, requestId }, signal)
    } catch (error) {
      deps.origins.forget(botId, requestId)
      if (signal.aborted) return closed()
      const lost = presetRefusalNow()
      if (lost !== undefined) return lost
      return {
        delivered: false,
        failure: { code: "rejected", message: messageOf(error), values: {} },
      }
    }
    return {
      delivered: true,
      receipt: { requestId, sessionId, mode, images: composed.images, saved: composed.saved },
    }
  })
}
