import type { RelayRecord } from "../managed/domain"
import type { OperatorAttachment, OperatorMessage } from "./contract"
import type { DshInvokeRequest, DshPeer, DshPromptPart, DshPromptRequest } from "./dsh"
import type { BotPrincipalVia } from "./principal"

export interface SessionOpsDeps {
  peerOf(botId: string, via: BotPrincipalVia): DshPeer
  invoke(request: DshInvokeRequest): Promise<unknown>
  upload(sessionId: string, attachment: OperatorAttachment): Promise<string>
  readonly relays: {
    recordRelay(requestId: string, relay: RelayRecord): Promise<void>
    dropRelay(requestId: string): Promise<void>
  }
  timeZone(botId: string): string
  newRequestId(): string
}

export interface SessionOps {
  prompt(message: OperatorMessage): Promise<void>
}

export function createSessionOps(deps: SessionOpsDeps): SessionOps {
  const contentOf = async (message: OperatorMessage): Promise<DshPromptPart[]> => {
    const receipts: DshPromptPart[] = []
    for (const attachment of message.attachments) {
      receipts.push({ type: "file", receiptId: await deps.upload(message.sessionId, attachment) })
    }
    return [
      ...(message.text === "" ? [] : [{ type: "text", text: message.text } as const]),
      ...receipts,
    ]
  }

  return {
    async prompt(message) {
      const content = await contentOf(message)
      const request: DshPromptRequest = {
        requestId: deps.newRequestId(),
        sessionId: message.sessionId,
        mode: message.mode,
        content,
        clientTimeZone: deps.timeZone(message.botId),
      }
      const { route } = message
      if (route.via === "peer") {
        await deps.relays.recordRelay(request.requestId, {
          botId: message.botId,
          sessionId: message.sessionId,
          peerMessages: [...route.peerMessages],
        })
      }
      try {
        await deps.invoke({
          namespace: "session",
          method: "prompt",
          args: { request },
          peer: deps.peerOf(message.botId, route.via),
        })
      } catch (error) {
        if (route.via === "peer") await deps.relays.dropRelay(request.requestId)
        throw error
      }
    },
  }
}
