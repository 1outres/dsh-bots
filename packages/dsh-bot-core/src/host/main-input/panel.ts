import type { BotAttachmentCapability, BotCommandOutcome } from "../../channel-contract"
import type {
  MainAppendResult,
  MainInputFailure,
  MainInputLimits,
  MainInputState,
  MainInputSubmission,
  MainPendingResult,
  MainSendResult,
  MainStageRequest,
  MainStageResult,
  MainStopResult,
} from "../../shared/main-input"
import { deliverToMain, type MainDeliveryDeps, type MainInputSource } from "../channels/delivery"
import type { RemoteCaller } from "../connectors/approvals"
import { BOT_REQUEST_RULES, createIdempotency } from "../idempotency"
import type { InputStaging } from "./staging"

export const WEB_INPUT_SOURCE_ID = "web"

export interface MainInputDeps {
  readonly delivery: MainDeliveryDeps
  readonly staging: InputStaging
  known(botId: string): boolean
  mainSessionOf(botId: string): string | undefined
  activityOf(sessionId: string): MainInputState["activity"]
  limits(): MainInputLimits
  stop(botId: string): Promise<BotCommandOutcome>
  readPending(botId: string, itemId: string): Promise<boolean>
  discardPending(botId: string, itemId: string): Promise<boolean>
  decodeBase64(data: string): Uint8Array
  now(): number
  readonly signal: AbortSignal
}

export interface MainInputPanel {
  state(caller: RemoteCaller | undefined, botId: string): MainInputState
  stage(caller: RemoteCaller | undefined, botId: string, request: MainStageRequest): MainStageResult
  append(
    caller: RemoteCaller | undefined,
    botId: string,
    attachmentId: string,
    offset: number,
    data: string,
  ): MainAppendResult
  discard(caller: RemoteCaller | undefined, botId: string, attachmentId: string): boolean
  send(
    caller: RemoteCaller | undefined,
    botId: string,
    submission: MainInputSubmission,
  ): Promise<MainSendResult>
  stop(caller: RemoteCaller | undefined, botId: string, requestId: string): Promise<MainStopResult>
  readPending(
    caller: RemoteCaller | undefined,
    botId: string,
    itemId: string,
  ): Promise<MainPendingResult>
  discardPending(
    caller: RemoteCaller | undefined,
    botId: string,
    itemId: string,
  ): Promise<MainPendingResult>
}

export function webAttachmentCapability(limits: MainInputLimits): BotAttachmentCapability {
  return { maxCount: limits.maxCount, maxBytes: limits.maxFileBytes }
}

const NOT_OWNER: MainInputFailure = {
  code: "not-owner",
  message: "Only the owner of this DeepSeek Harness writes to a bot's Main session.",
  values: {},
}

const UNKNOWN_BOT: MainInputFailure = {
  code: "unknown-bot",
  message: "The bot is not listed.",
  values: {},
}

const UNKNOWN_PENDING: MainInputFailure = {
  code: "unknown-pending",
  message: "The message is no longer waiting.",
  values: {},
}

class MainInputRefusal extends Error {
  constructor(readonly failure: MainInputFailure) {
    super(failure.message)
  }
}

export function createMainInputPanel(deps: MainInputDeps): MainInputPanel {
  const sendRequests = createIdempotency({
    now: deps.now,
    rules: BOT_REQUEST_RULES,
  })
  const stopRequests = createIdempotency({
    now: deps.now,
    rules: BOT_REQUEST_RULES,
  })
  const admitted = (
    caller: RemoteCaller | undefined,
    botId: string,
  ): MainInputFailure | undefined => {
    if (caller?.kind !== "owner") return NOT_OWNER
    if (!deps.known(botId)) return UNKNOWN_BOT
    return undefined
  }
  const source = (): MainInputSource => ({
    id: WEB_INPUT_SOURCE_ID,
    attachments: webAttachmentCapability(deps.limits()),
  })
  return {
    state(caller, botId) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) throw new MainInputRefusal(refused)
      const mainSessionId = deps.mainSessionOf(botId)
      return {
        botId,
        ...(mainSessionId === undefined ? {} : { mainSessionId }),
        activity: mainSessionId === undefined ? "idle" : deps.activityOf(mainSessionId),
        limits: deps.limits(),
      }
    },
    stage(caller, botId, request) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { staged: false, failure: refused }
      return deps.staging.stage(botId, request)
    },
    append(caller, botId, attachmentId, offset, data) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { appended: false, failure: refused }
      return deps.staging.append(botId, attachmentId, offset, deps.decodeBase64(data))
    },
    discard(caller, botId, attachmentId) {
      if (admitted(caller, botId) !== undefined) return false
      return deps.staging.discard(botId, attachmentId)
    },
    async send(caller, botId, submission) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { sent: false, failure: refused }
      return sendRequests.run(
        botId,
        submission.requestId,
        async () => {
          const resolved = deps.staging.resolve(botId, submission.attachments)
          if (!resolved.ok) return { sent: false, failure: resolved.failure }
          const result = await deliverToMain(
            deps.delivery,
            {
              botId,
              source: source(),
              header: undefined,
              content: {
                text: submission.text,
                sentAt: deps.now(),
                attachments: resolved.attachments,
              },
              origin: { kind: "web" },
              requestId: submission.requestId,
            },
            deps.signal,
          )
          if (!result.delivered) return { sent: false, failure: result.failure }
          deps.staging.release(botId, submission.attachments)
          return { sent: true, sessionId: result.receipt.sessionId, mode: result.receipt.mode }
        },
        (result) => result.sent,
      )
    },
    async stop(caller, botId, requestId) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { ok: false, failure: refused }
      return stopRequests.run(
        botId,
        requestId,
        async () => {
          const outcome = await deps.stop(botId)
          if (!outcome.ok) {
            return {
              ok: false,
              failure: {
                code: "stop-failed",
                message: outcome.message,
                values: {},
              },
            } as const
          }
          if (outcome.result.command !== "stop") {
            throw new Error(`stopping answered "${outcome.result.command}"`)
          }
          return { ok: true, outcome: outcome.result.outcome } as const
        },
        (result) => result.ok,
      )
    },
    async readPending(caller, botId, itemId) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { ok: false, failure: refused }
      return (await deps.readPending(botId, itemId))
        ? { ok: true }
        : { ok: false, failure: UNKNOWN_PENDING }
    },
    async discardPending(caller, botId, itemId) {
      const refused = admitted(caller, botId)
      if (refused !== undefined) return { ok: false, failure: refused }
      return (await deps.discardPending(botId, itemId))
        ? { ok: true }
        : { ok: false, failure: UNKNOWN_PENDING }
    },
  }
}
