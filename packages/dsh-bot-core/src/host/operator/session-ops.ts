import type { RelayRecord } from "../managed/domain"
import type {
  OperatorAttachment,
  OperatorCommand,
  OperatorCommandOutcome,
  OperatorFork,
  OperatorGoalChange,
  OperatorGoalOutcome,
  OperatorGoalRequest,
  OperatorInterrupt,
  OperatorMessage,
  OperatorQueueAction,
  OperatorQueueChange,
  OperatorRename,
  OperatorSubagentMessage,
  OperatorTarget,
} from "./contract"
import type {
  DshArchiveRequest,
  DshCreateGoalRequest,
  DshEditGoalRequest,
  DshForkRequest,
  DshInvokeRequest,
  DshPeer,
  DshPromptPart,
  DshPromptRequest,
  DshQueueAction,
  DshRenameRequest,
  DshSubagentPart,
  DshSubagentPromptRequest,
  DshUnarchiveRequest,
  DshUpdateQueueRequest,
} from "./dsh"
import type { BotPrincipalVia } from "./principal"
import {
  changedGoalOf,
  clearedGoalOf,
  commandOutcomeOf,
  createdGoalOf,
  forkedSessionOf,
} from "./results"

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
  continueTurn(target: OperatorTarget): Promise<void>
  updateQueue(change: OperatorQueueChange): Promise<void>
  archive(target: OperatorTarget): Promise<void>
  unarchive(target: OperatorTarget): Promise<void>
  fork(request: OperatorFork): Promise<string>
  rename(request: OperatorRename): Promise<void>
  goal(request: OperatorGoalRequest): Promise<OperatorGoalOutcome>
  command(request: OperatorCommand): Promise<OperatorCommandOutcome>
  promptSubagent(message: OperatorSubagentMessage): Promise<void>
  interruptSubagent(request: OperatorInterrupt): Promise<void>
}

const textPart = (text: string) => (text === "" ? [] : [{ type: "text", text } as const])

function queueActionOf(action: OperatorQueueAction): DshQueueAction {
  switch (action.kind) {
    case "edit":
      return { kind: "edit", content: [{ type: "text", text: action.text }] }
    case "remove":
    case "steer":
      return { kind: action.kind }
  }
}

const roundsOf = (maxRounds: number | undefined) =>
  maxRounds === undefined ? {} : { maxGoalRounds: maxRounds }

export function createSessionOps(deps: SessionOpsDeps): SessionOps {
  const call = (
    target: OperatorTarget,
    namespace: string,
    method: string,
    args: Readonly<Record<string, unknown>>,
  ) =>
    deps.invoke({
      namespace,
      method,
      args,
      peer: deps.peerOf(target.botId, target.route.via),
    })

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

  const promptRequest = (
    target: OperatorTarget,
    mode: DshPromptRequest["mode"],
    content: readonly DshPromptPart[],
  ): DshPromptRequest => ({
    requestId: deps.newRequestId(),
    sessionId: target.sessionId,
    mode,
    content,
    clientTimeZone: deps.timeZone(target.botId),
  })

  const relayed = async (target: OperatorTarget, request: DshPromptRequest) => {
    const { route } = target
    if (route.via === "peer") {
      await deps.relays.recordRelay(request.requestId, {
        botId: target.botId,
        sessionId: target.sessionId,
        peerMessages: [...route.peerMessages],
      })
    }
    try {
      await call(target, "session", "prompt", { request })
    } catch (error) {
      if (route.via === "peer") await deps.relays.dropRelay(request.requestId)
      throw error
    }
  }

  const goal = async (
    target: OperatorTarget,
    change: OperatorGoalChange,
  ): Promise<OperatorGoalOutcome> => {
    const agentId = target.sessionId
    switch (change.kind) {
      case "create": {
        const request: DshCreateGoalRequest = {
          objective: change.objective,
          ...roundsOf(change.maxRounds),
        }
        const value = await call(target, "goals", "create", { agentId, request })
        return { kind: "created", ref: createdGoalOf(value) }
      }
      case "edit": {
        const request: DshEditGoalRequest = {
          ...(change.objective === undefined ? {} : { objective: change.objective }),
          ...roundsOf(change.maxRounds),
        }
        const value = await call(target, "goals", "edit", { agentId, ref: change.ref, request })
        return { kind: "changed", goal: changedGoalOf(value, "goals/edit") }
      }
      case "clear": {
        const value = await call(target, "goals", "clear", { agentId, ref: change.ref })
        return { kind: "cleared", ref: clearedGoalOf(value) }
      }
      case "pause":
      case "resume":
      case "complete": {
        const value = await call(target, "goals", change.kind, { agentId, ref: change.ref })
        return { kind: "changed", goal: changedGoalOf(value, `goals/${change.kind}`) }
      }
    }
  }

  return {
    async prompt(message) {
      await relayed(message, promptRequest(message, message.mode, await contentOf(message)))
    },
    continueTurn: (target) => relayed(target, promptRequest(target, "queue", [])),
    async updateQueue(change) {
      const request: DshUpdateQueueRequest = {
        sessionId: change.sessionId,
        itemId: change.itemId,
        action: queueActionOf(change.action),
      }
      await call(change, "session", "updateQueue", { request })
    },
    async archive(target) {
      const request: DshArchiveRequest = { sessionId: target.sessionId, stopActivity: true }
      await call(target, "workspace", "archiveSession", { request })
    },
    async unarchive(target) {
      const request: DshUnarchiveRequest = { sessionId: target.sessionId }
      await call(target, "workspace", "unarchiveSession", { request })
    },
    async fork(input) {
      const request: DshForkRequest = {
        sessionId: input.sessionId,
        ...(input.atSeq === undefined ? {} : { atSeq: input.atSeq }),
      }
      return forkedSessionOf(await call(input, "session", "fork", { request }))
    },
    async rename(input) {
      const request: DshRenameRequest = { sessionId: input.sessionId, title: input.title }
      await call(input, "session", "rename", { request })
    },
    goal: (request) => goal(request, request.change),
    async command(request) {
      const value = await call(request, "commands", "execute", {
        agentId: request.sessionId,
        line: request.line,
        submittedAttachments: [],
      })
      return commandOutcomeOf(value)
    },
    async promptSubagent(message) {
      const request: DshSubagentPromptRequest = {
        requestId: deps.newRequestId(),
        childSessionId: message.sessionId,
        delivery: message.mode,
        content: subagentContentOf(message),
        clientTimeZone: deps.timeZone(message.botId),
      }
      await call(message, "subagents", "prompt", { request })
    },
    async interruptSubagent(request) {
      await call(request, "subagents", "interruptByUser", { childSessionId: request.sessionId })
    },
  }
}
