import type { ConnectorPanelStream } from "@loutres/dsh-bot-core"
import type { DeviceKey, InputNote } from "../contract"
import type {
  NamedElement,
  ScreenClock,
  ScreenDown,
  ScreenHolder,
  ScreenRequest,
  ScreenUp,
  StillFrame,
} from "../screen/contract"
import { parseScreenDown } from "../screen/protocol"
import { holdsControl } from "./abilities"
import type { Gesture } from "./gesture"

export interface ScreenState {
  readonly status: "connecting" | "connected" | "paused" | "disconnected"
  readonly frame: StillFrame | null
  readonly absent: Extract<ScreenDown, { type: "absent" }> | null
  readonly trouble: string | null
  readonly heardAt: number
  readonly retryAt: number | null
  readonly failure: string | null
  readonly holder: ScreenHolder
  readonly request: ScreenRequest | null
  readonly sending: {
    readonly id: number
    readonly startedAt: number
    readonly cancelling: boolean
  } | null
  readonly typedId: number | null
  readonly typedNotes: readonly InputNote[]
  readonly problem: { readonly code: string; readonly message: string } | null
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
const NOT_HOLDING = { holder: "agent", request: null, sending: null } as const

export class ScreenSession {
  private state: ScreenState
  private stream: ConnectorPanelStream | undefined
  private cancelRetry: () => void = () => {}
  private retryMs = FIRST_RETRY_MS
  private texts = 0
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
      typedId: null,
      typedNotes: [],
      problem: null,
      ...NOT_HOLDING,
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
    this.set({
      status: "connecting",
      retryAt: null,
      failure: null,
      trouble: null,
      ...NOT_HOLDING,
    })
    void this.follow(stream)
  }

  take(): void {
    this.act({ type: "take" })
  }

  release(): void {
    this.act({ type: "release" })
  }

  decline(): void {
    this.act({ type: "decline" })
  }

  start(): void {
    this.act({ type: "start" })
  }

  gesture(gesture: Gesture): void {
    this.act(gesture)
  }

  press({ role, label, rect }: NamedElement): void {
    const { frame } = this.state
    if (frame === null) return
    this.act({ type: "press", element: { role, label, rect }, screen: frame.screen })
  }

  key(key: DeviceKey): void {
    this.act({ type: "key", key })
  }

  sendText(value: string): void {
    if (this.state.sending !== null) return
    this.texts += 1
    const id = this.texts
    this.act({ type: "text", id, value })
    this.set({ sending: { id, startedAt: this.deps.clock.now(), cancelling: false } })
  }

  cancelText(): void {
    const { sending } = this.state
    if (sending === null || sending.cancelling) return
    this.act({ type: "cancelText", id: sending.id })
    this.set({ sending: { ...sending, cancelling: true } })
  }

  private act(item: ScreenUp): void {
    if (this.stream === undefined) return
    this.set({ problem: null, typedNotes: [] })
    this.stream.send(item)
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
    switch (item.type) {
      case "control":
        this.controlled(item)
        return
      case "refused":
        this.set({ problem: { code: item.code, message: item.message } })
        return
      case "typed":
        this.set({ sending: null, typedId: item.id, typedNotes: item.notes })
        return
      case "not-typed":
        this.set({ sending: null, problem: { code: item.code, message: item.message } })
        return
      default:
        this.pictured(item)
    }
  }

  private controlled({ holder, request }: Extract<ScreenDown, { type: "control" }>): void {
    this.set({ holder, request })
    if (this.deps.page.hidden() && !this.holding()) this.pause()
  }

  private holding(): boolean {
    return holdsControl(this.state)
  }

  private pause(): void {
    this.disconnect()
    this.set({ status: "paused", retryAt: null, failure: null, ...NOT_HOLDING })
  }

  private pictured(
    item: Extract<ScreenDown, { type: "still" | "same" | "absent" | "trouble" }>,
  ): void {
    if (item.type !== "trouble") this.retryMs = FIRST_RETRY_MS
    const age = item.type === "still" || item.type === "same" ? item.ageMs : 0
    const heard = { status: "connected", heardAt: this.deps.clock.now() - age } as const
    switch (item.type) {
      case "still":
        this.set({ ...heard, frame: item, absent: null, trouble: null })
        return
      case "same": {
        const { frame } = this.state
        this.set({
          ...heard,
          frame: frame === null ? null : { ...frame, takenAt: item.takenAt, ageMs: item.ageMs },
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
    const problem = this.state.sending === null ? null : { code: "lost", message: "" }
    this.set({
      status: "disconnected",
      failure,
      retryAt: this.deps.clock.now() + wait,
      problem,
      ...NOT_HOLDING,
    })
    this.cancelRetry = this.deps.clock.later(wait, () => this.connect())
  }

  private visibility(): void {
    if (this.deps.page.hidden()) {
      if (!this.holding()) this.pause()
    } else if (this.state.status === "paused") {
      this.connect()
    }
  }

  private set(change: Partial<ScreenState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of [...this.listeners]) listener()
  }
}
