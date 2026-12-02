import type { RelayRecord } from "../managed/domain"
import type {
  OperatorAttachment,
  OperatorInterrupt,
  OperatorMessage,
  OperatorSubagentMessage,
} from "./contract"
import type {
  DshInvokeRequest,
  DshPeer,
  DshPromptPart,
  DshPromptRequest,
  DshSubagentPart,
  DshSubagentPromptRequest,
} from "./dsh"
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
  encodeBase64(data: Uint8Array): string
  newRequestId(): string
}

export interface SessionOps {
  prompt(message: OperatorMessage): Promise<void>
  promptSubagent(message: OperatorSubagentMessage): Promise<void>
  interruptSubagent(request: OperatorInterrupt): Promise<void>
}

const textPart = (text: string) => (text === "" ? [] : [{ type: "text", text } as const])

export function createSessionOps(deps: SessionOpsDeps): SessionOps {
  const contentOf = async (message: OperatorMessage): Promise<DshPromptPart[]> => {
    const receipts: DshPromptPart[] = []
    for (const attachment of message.attachments) {
      receipts.push({ type: "file", receiptId: await deps.upload(message.sessionId, attachment) })
    }
    return [...textPart(message.text), ...receipts]
  }

  const subagentContentOf = (message: OperatorSubagentMessage): DshSubagentPart[] => [
    ...textPart(message.text),
    ...message.images.map(
      (image): DshSubagentPart => ({
        type: "image",
        mediaType: image.mediaType,
        data: deps.encodeBase64(image.data),
        name: image.name,
      }),
    ),
  ]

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
    async promptSubagent(message) {
      const request: DshSubagentPromptRequest = {
        requestId: deps.newRequestId(),
        childSessionId: message.sessionId,
        delivery: message.mode,
        content: subagentContentOf(message),
        clientTimeZone: deps.timeZone(message.botId),
      }
      await deps.invoke({
        namespace: "subagents",
        method: "prompt",
        args: { request },
        peer: deps.peerOf(message.botId, message.route.via),
      })
    },
    async interruptSubagent(request) {
      await deps.invoke({
        namespace: "subagents",
        method: "interruptByUser",
        args: { childSessionId: request.sessionId },
        peer: deps.peerOf(request.botId, request.route.via),
      })
    },
  }
}
