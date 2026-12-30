import type { ConnectorPanelStream } from "@loutres/dsh-bot-core"
import type { ScreenClock, ScreenDown, StillFrame } from "../screen/contract"
import { parseScreenDown } from "../screen/protocol"

export interface ScreenState {
  readonly status: "connecting" | "connected" | "paused" | "disconnected"
  readonly frame: StillFrame | null
  readonly absent: Extract<ScreenDown, { type: "absent" }> | null
  readonly trouble: string | null
  readonly heardAt: number
  readonly retryAt: number | null
  readonly failure: string | null
}

export interface ScreenPage {
  hidden(): boolean
  onChange(listener: () => void): () => void
}

export interface ScreenSessionDeps {
  open(): ConnectorPanelStream
  readonly page: ScreenPage
  readonly clock: ScreenClock
}

const FIRST_RETRY_MS = 2_000
const MAX_RETRY_MS = 30_000

export class ScreenSession {
  private state: ScreenState
  private stream: ConnectorPanelStream | undefined
  private cancelRetry: () => void = () => {}
  private retryMs = FIRST_RETRY_MS
  private readonly offPage: () => void
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: ScreenSessionDeps) {
    this.state = {
      status: "connecting",
      frame: null,
      absent: null,
      trouble: null,
      heardAt: deps.clock.now(),
      retryAt: null,
      failure: null,
    }
    this.offPage = deps.page.onChange(() => this.visibility())
    if (deps.page.hidden()) this.set({ status: "paused" })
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
    this.disconnect()
    const stream = this.deps.open()
    this.stream = stream
    this.set({ status: "connecting", retryAt: null, failure: null, trouble: null })
    void this.follow(stream)
  }

  dispose(): void {
    this.offPage()
    this.disconnect()
    this.listeners.clear()
  }

  private disconnect(): void {
    this.cancelRetry()
    this.cancelRetry = () => {}
    const { stream } = this
    this.stream = undefined
    stream?.dispose()
  }

  private async follow(stream: ConnectorPanelStream): Promise<void> {
    let failure: string | null = null
    try {
      for await (const item of stream) {
        if (this.stream !== stream) return
        this.receive(parseScreenDown(item))
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (this.stream === stream) this.lost(failure)
  }

  private receive(item: ScreenDown): void {
    if (item.type !== "trouble") this.retryMs = FIRST_RETRY_MS
    const heard = { status: "connected", heardAt: this.deps.clock.now() } as const
    switch (item.type) {
      case "still":
        this.set({ ...heard, frame: item, absent: null, trouble: null })
        return
      case "same": {
        const { frame } = this.state
        this.set({
          ...heard,
          frame: frame === null ? null : { ...frame, takenAt: item.takenAt },
          trouble: null,
        })
        return
      }
      case "absent":
        this.set({ ...heard, frame: null, absent: item, trouble: null })
        return
      case "trouble":
        this.set({ ...heard, trouble: item.message })
        return
    }
  }

  private lost(failure: string | null): void {
    this.disconnect()
    const wait = this.retryMs
    this.retryMs = Math.min(wait * 2, MAX_RETRY_MS)
    this.set({ status: "disconnected", failure, retryAt: this.deps.clock.now() + wait })
    this.cancelRetry = this.deps.clock.later(wait, () => this.connect())
  }

  private visibility(): void {
    if (this.deps.page.hidden()) {
      this.disconnect()
      this.set({ status: "paused", retryAt: null, failure: null })
    } else if (this.state.status === "paused") {
      this.connect()
    }
  }

  private set(change: Partial<ScreenState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of [...this.listeners]) listener()
  }
}
