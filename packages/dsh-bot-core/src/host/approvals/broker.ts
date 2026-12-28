import type {
  ApprovalBroker,
  ApprovalToken,
  ConnectorPreview,
  ConnectorReadinessView,
  PendingCall,
  TargetKindHandle,
  ToolOutcome,
} from "@loutres/dsh-connectors/contract"
import type { BotSessionKind } from "../../internal"
import {
  type ConnectorAction,
  type ConnectorActionState,
  type ConnectorDecision,
  type ConnectorDecisionOrigin,
  isTerminalActionState,
} from "../../shared/approvals"
import { storageClosed } from "../storage/lifetime"
import { isOpen } from "./action"
import type { Deadlines } from "./deadlines"
import type { ConnectorLedger } from "./ledger"
import {
  awaitingReply,
  type ConnectorNotice,
  type ConnectorToolReply,
  cancelledReply,
  endedNotice,
  endedReply,
  pendingListReply,
} from "./texts"

export interface ConnectorDecisionRequest {
  readonly botId: string
  readonly actionId: string
  readonly decision: ConnectorDecision
  readonly origin: ConnectorDecisionOrigin
}

export type ConnectorDecisionOutcome =
  | { readonly ok: true; readonly action: ConnectorAction }
  | { readonly ok: false; readonly code: "not-found" }
  | {
      readonly ok: false
      readonly code: "settled"
      readonly state: ConnectorActionState
      readonly action: ConnectorAction
    }

export interface PeerTurnMark {
  readonly peerName: string | undefined
}

export const PEER_REQUEST_LABEL = "Peer request"

export function peerRequestText(mark: PeerTurnMark): string {
  return mark.peerName === undefined
    ? "asked in a turn that took in a message from a peer bot"
    : `asked in a turn that took in a message from peer bot ${mark.peerName}`
}

export interface ConnectorBrokerDeps {
  ledger: ConnectorLedger
  deadlines: Deadlines
  peerTurn(sessionId: string): PeerTurnMark | undefined
  shield<T>(botId: string, tool: string, value: T): Promise<T>
  notify(botId: string, notice: ConnectorNotice): Promise<void>
  newId(): string
  now(): number
  later(ms: number, work: () => void): () => void
  readonly retentionMs: number
  warn(message: string): void
  account(connectionId: string): string
  callerKind(botId: string, sessionId: string): BotSessionKind | undefined
  readonly platform: {
    handle(): TargetKindHandle
    readonly readiness: Pick<ConnectorReadinessView, "readiness" | "subscribe">
  }
}

export interface ConnectorBroker extends ApprovalBroker {
  recordDecision(request: ConnectorDecisionRequest): Promise<ConnectorDecisionOutcome>
  cancel(botId: string, actionId: string): Promise<ConnectorToolReply>
  pending(botId: string): ConnectorToolReply
  recover(): Promise<void>
  prune(keep: (botId: string) => boolean): Promise<void>
  dispose(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createConnectorBroker(deps: ConnectorBrokerDeps): ConnectorBroker {
  const { ledger } = deps
  const lifetime = new AbortController()
  const attendance = new Map<string, number>()
  const uncollected = new Set<string>()
  const waiters = new Map<string, Set<() => void>>()
  const running = new Set<string>()

  const send = (action: ConnectorAction) => {
    const notice = endedNotice(action)
    if (notice === undefined) return
    deps.notify(action.botId, notice).catch((error: unknown) => {
      if (storageClosed(error)) return
      deps.warn(
        `bot-core: could not queue the notice of connector action "${action.id}": ${messageOf(error)}`,
      )
    })
  }

  const attend = (actionId: string) => {
    attendance.set(actionId, (attendance.get(actionId) ?? 0) + 1)
    let released = false
    return (collected: boolean) => {
      if (released) return
      released = true
      const left = (attendance.get(actionId) ?? 1) - 1
      if (left > 0) attendance.set(actionId, left)
      else attendance.delete(actionId)
      if (collected) uncollected.delete(actionId)
      if (left > 0 || !uncollected.delete(actionId)) return
      const action = ledger.get(actionId)
      if (action !== undefined) send(action)
    }
  }

  const expire = (actionId: string) => {
    ledger.advance(actionId, { kind: "expire", at: deps.now() })
  }

  const abandon = (actionId: string) => {
    ledger.advance(actionId, {
      kind: "fail",
      at: deps.now(),
      reason:
        "its connector was not registered and ready before the action expired, so it did not run",
    })
  }

  const platformReady = (action: ConnectorAction): boolean =>
    action.entryId !== undefined &&
    deps.platform.readiness.readiness({ kind: "bot", id: action.botId }, action.entryId).state ===
      "ready"

  const runPlatformApproved = async (action: ConnectorAction, token: ApprovalToken) => {
    const started = ledger.advance(action.id, { kind: "start", at: deps.now() })
    if (started?.ok !== true) return
    const fail = (reason: string) => {
      ledger.advance(action.id, { kind: "fail", at: deps.now(), reason })
    }
    try {
      await started.stored
    } catch {
      fail("bot-core could not record that the action started, so it did not run")
      return
    }
    const decision =
      started.action.status.state === "executing" ? started.action.status.decision : undefined
    let outcome: ToolOutcome
    try {
      outcome = await deps.platform.handle().runApproved({
        token,
        decision: { kind: "approve", at: decision?.at ?? deps.now() },
        signal: lifetime.signal,
      })
    } catch (error) {
      fail(`the connector platform could not run the approved call: ${messageOf(error)}`)
      return
    }
    if (lifetime.signal.aborted && outcome.kind !== "result") return
    if (outcome.kind === "result") {
      let result = outcome.result
      try {
        result = await deps.shield(
          action.botId,
          `${action.connectorId}_${action.tool}`,
          outcome.result,
        )
      } catch {
        fail("its result could not be checked by the vault guard, so it was not kept")
        return
      }
      ledger.advance(action.id, {
        kind: "succeed",
        at: deps.now(),
        result: result.data ?? null,
        ...(result.text === undefined ? {} : { text: result.text }),
      })
      return
    }
    if (outcome.kind === "refused") {
      fail(outcome.reason)
      return
    }
    fail("the connector platform left the approved call pending, so it did not run")
  }

  const runApproved = (actionId: string) => {
    const action = ledger.get(actionId)
    if (action?.status.state !== "approved" || running.has(actionId)) return
    if (action.token === undefined) return
    if (action.entryId === undefined) {
      ledger.advance(action.id, {
        kind: "fail",
        at: deps.now(),
        reason: "the approval names no connector entry, so it did not run",
      })
      return
    }
    if (!platformReady(action)) return
    running.add(actionId)
    void runPlatformApproved(action, action.token)
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        deps.warn(`bot-core: connector action "${actionId}" did not run: ${messageOf(error)}`)
      })
      .finally(() => running.delete(actionId))
  }

  const followPlatformTerminal = (action: ConnectorAction) => {
    const token = action.token
    if (token === undefined) return
    switch (action.status.state) {
      case "rejected":
        void deps.platform
          .handle()
          .runApproved({
            token,
            decision: { kind: "reject" },
            signal: AbortSignal.timeout(30_000),
          })
          .catch((error: unknown) => {
            if (storageClosed(error)) return
            deps.warn(
              `bot-core: could not tell the connector platform that action "${action.id}" was rejected: ${messageOf(error)}`,
            )
          })
        return
      case "expired":
      case "cancelled":
      case "dropped":
      case "failed":
      case "interrupted":
        void deps.platform
          .handle()
          .withdraw(token)
          .catch((error: unknown) => {
            if (storageClosed(error)) return
            deps.warn(
              `bot-core: could not withdraw the approval of connector action "${action.id}": ${messageOf(error)}`,
            )
          })
        return
      default:
        return
    }
  }

  const track = (action: ConnectorAction) => {
    switch (action.status.state) {
      case "pending":
        deps.deadlines.arm(action.id, action.expiresAt, () => expire(action.id))
        return
      case "approved":
        deps.deadlines.arm(action.id, action.expiresAt, () => abandon(action.id))
        runApproved(action.id)
        return
      default:
        deps.deadlines.disarm(action.id)
    }
  }

  const offLedger = ledger.subscribe(({ action }) => {
    track(action)
    for (const wake of [...(waiters.get(action.id) ?? [])]) wake()
    if (!isTerminalActionState(action.status.state)) return
    followPlatformTerminal(action)
    if ((attendance.get(action.id) ?? 0) > 0) uncollected.add(action.id)
    else send(action)
  })
  const offPlatformReadiness = deps.platform.readiness.subscribe((target, entryId) => {
    if (target.kind !== "bot") return
    for (const action of ledger.list(target.id)) {
      if (
        action.status.state === "approved" &&
        action.token !== undefined &&
        action.entryId === entryId
      ) {
        runApproved(action.id)
      }
    }
  })

  const wait = async (actionId: string, until: number, signal: AbortSignal) => {
    const release = attend(actionId)
    const onAbort = () => release(false)
    signal.addEventListener("abort", onAbort, { once: true })
    try {
      for (;;) {
        const action = ledger.get(actionId)
        if (action === undefined) throw new Error(`connector action "${actionId}" is gone`)
        if (isTerminalActionState(action.status.state)) {
          release(true)
          return action
        }
        const pending = action.status.state === "pending"
        if (signal.aborted || lifetime.signal.aborted || (pending && deps.now() >= until)) {
          return action
        }
        await new Promise<void>((resolve) => {
          const set = waiters.get(actionId) ?? new Set<() => void>()
          waiters.set(actionId, set)
          let cancelTimer = () => {}
          const wake = () => {
            set.delete(wake)
            if (set.size === 0) waiters.delete(actionId)
            cancelTimer()
            signal.removeEventListener("abort", wake)
            resolve()
          }
          set.add(wake)
          if (pending) cancelTimer = deps.later(Math.max(0, until - deps.now()), wake)
          signal.addEventListener("abort", wake, { once: true })
        })
      }
    } finally {
      signal.removeEventListener("abort", onAbort)
      release(false)
    }
  }

  const submit = async (call: PendingCall, signal: AbortSignal): Promise<ToolOutcome> => {
    if (signal.aborted)
      return { kind: "refused", reason: "the call was cancelled before it was asked" }
    const botId = call.target.id
    const connectorId = call.entry.connector ?? call.entry.source
    const twin = ledger.pendingTwin(botId, connectorId, call.tool, call.args, call.account)
    let action: ConnectorAction
    if (twin !== undefined) {
      if (twin.token === undefined) {
        throw new Error("an older approval for this call is still pending without a platform token")
      }
      await deps.platform.handle().withdraw(call.token)
      action = twin
    } else {
      const peer = deps.peerTurn(call.sessionId ?? "")
      const preview: ConnectorPreview = {
        ...call.preview,
        fields: [
          ...(call.account === undefined
            ? []
            : [{ label: "Account", value: deps.account(call.account) }]),
          ...(peer === undefined
            ? []
            : [{ label: PEER_REQUEST_LABEL, value: peerRequestText(peer) }]),
          ...call.preview.fields,
        ],
      }
      const now = deps.now()
      action = {
        id: deps.newId(),
        botId,
        connectorId,
        tool: call.tool,
        args: call.args,
        preview,
        ...(call.snapshot === undefined ? {} : { snapshot: call.snapshot }),
        ...(call.account === undefined ? {} : { connectionId: call.account }),
        entryId: call.entry.id,
        token: call.token,
        sessionId: call.sessionId ?? "",
        createdAt: now,
        expiresAt: now + call.ask.ttlMs,
        status: { state: "pending" },
      }
      await ledger.create(action)
    }
    const until = Math.min(deps.now() + call.ask.waitMs, action.expiresAt)
    const settled = await wait(action.id, until, signal)
    const caller = deps.callerKind(botId, call.sessionId ?? "") ?? "main"
    if (isTerminalActionState(settled.status.state)) {
      const reply = endedReply(settled, caller)
      return { kind: "result", result: { text: reply.text, data: reply.data } }
    }
    return { kind: "pending", message: awaitingReply(settled, caller).text }
  }

  return {
    submit,
    async recordDecision(request) {
      const current = ledger.get(request.actionId)
      if (current === undefined || current.botId !== request.botId) {
        return { ok: false, code: "not-found" }
      }
      const transition = ledger.advance(request.actionId, {
        kind: request.decision,
        origin: request.origin,
        at: deps.now(),
      })
      if (transition === undefined) return { ok: false, code: "not-found" }
      if (!transition.ok) {
        return { ok: false, code: "settled", state: transition.from, action: current }
      }
      await transition.stored.catch(() => {})
      return { ok: true, action: ledger.get(request.actionId) ?? transition.action }
    },
    async cancel(botId, actionId) {
      const current = ledger.get(actionId)
      if (current === undefined || current.botId !== botId) {
        throw new Error(`no connector action "${actionId}" of this bot`)
      }
      const transition = ledger.advance(actionId, { kind: "cancel", at: deps.now() })
      if (transition === undefined || !transition.ok) {
        throw new Error(
          `connector action "${actionId}" is ${current.status.state}, so it cannot be cancelled`,
        )
      }
      await transition.stored.catch(() => {})
      return cancelledReply(transition.action)
    },
    pending: (botId) => pendingListReply(ledger.list(botId).filter(isOpen)),
    async recover() {
      for (const action of ledger.all()) {
        if (action.status.state === "executing") {
          ledger.advance(action.id, { kind: "interrupt", at: deps.now() })
        } else {
          track(action)
        }
      }
    },
    prune: (keep) => ledger.prune(deps.now() - deps.retentionMs, keep),
    dispose() {
      lifetime.abort()
      offLedger()
      offPlatformReadiness()
      deps.deadlines.dispose()
      for (const set of waiters.values()) for (const wake of [...set]) wake()
    },
  }
}
