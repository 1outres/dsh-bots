import type { ConnectorStatus } from "@loutres/dsh-connectors/contract"
import type { HandoffWording } from "./wording"

export type ConnectorRequest = NonNullable<ConnectorStatus["request"]>

export type Controller = "agent" | "human"

export type ControlNotice = "control-returned" | "reconnected"

export type ViewerId = symbol

export type ViewerControl = "agent" | "self" | "other"

export type ControlReturn = "handed-back" | "viewer-left"

export interface ControlView {
  readonly controller: Controller
  readonly since: number
  readonly request?: ConnectorRequest
}

export type ControlChange =
  | { readonly kind: "taken" }
  | { readonly kind: "take-failed" }
  | { readonly kind: "returned"; readonly how: ControlReturn }
  | { readonly kind: "requested"; readonly request: ConnectorRequest }
  | { readonly kind: "declined"; readonly requestId: string }
  | { readonly kind: "request-ended"; readonly requestId: string }

type Listener = (botId: string, change: ControlChange) => void

interface Seat {
  holder: ViewerId | undefined
  settled: boolean
  before: ViewerId | undefined
  operated: boolean
  since: number
  notices: Set<ControlNotice>
  connections: number
  request: ConnectorRequest | undefined
}

export class HumanControl {
  private readonly bots = new Map<string, Seat>()
  private readonly listeners = new Set<Listener>()
  private requests = 0

  constructor(
    private readonly now: () => number,
    private readonly wording: HandoffWording,
  ) {}

  private entry(botId: string): Seat {
    let entry = this.bots.get(botId)
    if (entry === undefined) {
      entry = {
        holder: undefined,
        settled: false,
        before: undefined,
        operated: false,
        since: this.now(),
        notices: new Set(),
        connections: 0,
        request: undefined,
      }
      this.bots.set(botId, entry)
    }
    return entry
  }

  private publish(botId: string, change: ControlChange): void {
    for (const listener of [...this.listeners]) listener(botId, change)
  }

  view(botId: string): ControlView {
    const entry = this.entry(botId)
    return {
      controller: entry.holder === undefined ? "agent" : "human",
      since: entry.since,
      ...(entry.request === undefined ? {} : { request: entry.request }),
    }
  }

  viewOf(botId: string, viewer: ViewerId): ViewerControl {
    const holder = this.entry(botId).holder
    if (holder === undefined) return "agent"
    return holder === viewer ? "self" : "other"
  }

  holds(botId: string, viewer: ViewerId): boolean {
    return this.entry(botId).holder === viewer
  }

  take(botId: string, viewer: ViewerId): void {
    const entry = this.entry(botId)
    if (entry.holder === viewer) return
    const fromAgent = entry.holder === undefined
    if (entry.settled) entry.before = entry.holder
    entry.settled = false
    entry.holder = viewer
    if (fromAgent) entry.since = this.now()
    this.publish(botId, { kind: "taken" })
  }

  settle(botId: string, viewer: ViewerId): void {
    const entry = this.entry(botId)
    if (entry.holder !== viewer) return
    entry.settled = true
    entry.before = undefined
    entry.operated = true
  }

  leave(botId: string, viewer: ViewerId): void {
    const entry = this.entry(botId)
    if (entry.before === viewer) entry.before = undefined
  }

  release(botId: string, viewer: ViewerId, how: ControlReturn): void {
    const entry = this.entry(botId)
    if (entry.holder !== viewer) return
    this.vacate(entry)
    entry.notices.add("control-returned")
    this.publish(botId, { kind: "returned", how })
  }

  abandon(botId: string, viewer: ViewerId): void {
    const entry = this.entry(botId)
    if (entry.holder !== viewer) return
    if (entry.before !== undefined && entry.before !== viewer) {
      entry.holder = entry.before
      entry.before = undefined
      this.publish(botId, { kind: "taken" })
    } else if (entry.operated) {
      this.release(botId, viewer, "viewer-left")
    } else {
      this.vacate(entry)
      this.publish(botId, { kind: "take-failed" })
    }
  }

  private vacate(entry: Seat): void {
    entry.holder = undefined
    entry.settled = false
    entry.before = undefined
    entry.operated = false
    entry.since = this.now()
  }

  request(botId: string, reason: string): ConnectorRequest {
    const entry = this.entry(botId)
    if (entry.request !== undefined) {
      throw new Error("HANDOFF_PENDING: this bot already waits for a person to take over")
    }
    this.requests += 1
    const request: ConnectorRequest = {
      id: `${this.wording.requestTool}-${this.requests}`,
      reason,
      since: this.now(),
    }
    entry.request = request
    this.publish(botId, { kind: "requested", request })
    return request
  }

  decline(botId: string): void {
    const request = this.entry(botId).request
    if (request === undefined) return
    this.publish(botId, { kind: "declined", requestId: request.id })
  }

  endRequest(botId: string, requestId: string): void {
    const entry = this.entry(botId)
    if (entry.request?.id !== requestId) return
    entry.request = undefined
    this.publish(botId, { kind: "request-ended", requestId })
  }

  connected(botId: string): void {
    const entry = this.entry(botId)
    entry.connections += 1
    if (entry.connections > 1) entry.notices.add("reconnected")
  }

  takeNotices(botId: string): readonly ControlNotice[] {
    const entry = this.entry(botId)
    const notices = [...entry.notices]
    entry.notices.clear()
    return notices
  }

  status(botId: string): ConnectorStatus {
    const { wording } = this
    const view = this.view(botId)
    const waiting = view.request !== undefined && view.controller !== "human"
    return {
      text:
        view.controller === "human" ? wording.operating : waiting ? wording.waiting : wording.idle,
      tone: view.controller === "human" ? "busy" : waiting ? "warning" : "neutral",
      ...(view.controller === "human" ? { operatedBy: "person" as const } : {}),
      ...(view.request === undefined ? {} : { request: view.request }),
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  forget(botId: string): void {
    this.bots.delete(botId)
  }
}
