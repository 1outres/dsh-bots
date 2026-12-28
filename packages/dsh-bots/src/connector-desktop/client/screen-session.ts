import type { ConnectorPanelStream } from "@loutres/dsh-bot-core"
import RFB from "@novnc/novnc"
import type { Resolution } from "../shared/resolution"
import type { ScreenHolder, ScreenRequest } from "../shared/screen"
import { ScreenChannel } from "./channel"

export type ScreenStatus = "connecting" | "connected" | "paused" | "disconnected"

export interface ScreenState {
  readonly status: ScreenStatus
  readonly holder: ScreenHolder
  readonly request: ScreenRequest | null
  readonly resolution?: Resolution
  readonly retryAt?: number
}

export interface ScreenTimers {
  now(): number
  later(ms: number, work: () => void): () => void
}

export interface ScreenSessionDeps {
  open(): ConnectorPanelStream
  readonly target: HTMLElement
  readonly page: {
    hidden(): boolean
    onChange(listener: () => void): () => void
  }
  readonly timers: ScreenTimers
}

const FIRST_RETRY_MS = 2_000
const MAX_RETRY_MS = 30_000
const INITIAL: ScreenState = { status: "connecting", holder: "agent", request: null }

export class ScreenSession {
  private state: ScreenState = INITIAL
  private readonly listeners = new Set<() => void>()
  private channel: ScreenChannel | undefined
  private rfb: RFB | undefined
  private cancelRetry: (() => void) | undefined
  private retryMs = FIRST_RETRY_MS
  private readonly offPage: () => void
  private disposed = false

  constructor(private readonly deps: ScreenSessionDeps) {
    this.offPage = deps.page.onChange(() => this.visibility())
    if (deps.page.hidden()) this.set({ ...INITIAL, status: "paused" })
    else this.connect()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getSnapshot = (): ScreenState => this.state

  connect(): void {
    if (this.disposed) return
    this.teardown()
    this.set({
      ...INITIAL,
      request: this.state.request,
      ...(this.state.resolution === undefined ? {} : { resolution: this.state.resolution }),
    })
    const channel = new ScreenChannel(this.deps.open(), {
      control: (holder, request) => {
        if (this.channel !== channel) return
        if (this.rfb !== undefined) this.rfb.viewOnly = holder !== "self"
        this.set({ holder, request })
        if (holder === "self") this.rfb?.focus()
      },
      size: (width, height) => {
        if (this.channel !== channel) return
        this.set({ resolution: { width, height } })
      },
    })
    const rfb = new RFB(this.deps.target, channel, { shared: true })
    rfb.viewOnly = true
    rfb.scaleViewport = true
    rfb.resizeSession = false
    rfb.focusOnClick = true
    rfb.background = "transparent"
    rfb.qualityLevel = 6
    rfb.compressionLevel = 2
    rfb.addEventListener("connect", () => {
      if (this.rfb !== rfb) return
      this.retryMs = FIRST_RETRY_MS
      this.set({ status: "connected" })
    })
    rfb.addEventListener("disconnect", () => {
      if (this.rfb !== rfb) return
      this.rfb = undefined
      this.channel = undefined
      this.deps.target.replaceChildren()
      this.lost()
    })
    this.channel = channel
    this.rfb = rfb
  }

  take(): void {
    this.channel?.control("take")
  }

  release(): void {
    this.channel?.control("release")
  }

  decline(): void {
    this.channel?.control("decline")
  }

  ctrlAltDel(): void {
    this.rfb?.sendCtrlAltDel()
  }

  dispose(): void {
    this.disposed = true
    this.offPage()
    this.teardown()
    this.listeners.clear()
  }

  private lost(): void {
    const delay = this.retryMs
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS)
    this.set({
      status: "disconnected",
      holder: "agent",
      retryAt: this.deps.timers.now() + delay,
    })
    this.cancelRetry = this.deps.timers.later(delay, () => {
      this.cancelRetry = undefined
      if (this.deps.page.hidden()) this.set({ ...INITIAL, status: "paused" })
      else this.connect()
    })
  }

  private visibility(): void {
    if (this.disposed) return
    if (this.deps.page.hidden()) {
      if (this.state.holder === "self" || this.state.status === "paused") return
      this.teardown()
      this.set({ status: "paused", holder: "agent" })
    } else if (this.state.status === "paused") {
      this.connect()
    }
  }

  private teardown(): void {
    this.cancelRetry?.()
    this.cancelRetry = undefined
    const rfb = this.rfb
    this.rfb = undefined
    this.channel = undefined
    rfb?.disconnect()
    this.deps.target.replaceChildren()
  }

  private set(patch: Partial<ScreenState>): void {
    const next: ScreenState = { ...this.state, ...patch }
    const { retryAt: _retryAt, ...rest } = next
    this.state = next.status === "disconnected" ? next : rest
    for (const listener of [...this.listeners]) listener()
  }
}
