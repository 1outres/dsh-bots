import type { ConnectorPanelStream } from "@loutres/dsh-bot-core"
import type { PoolCommand, PoolDown, PoolView } from "../shared/pool"

export interface PoolState {
  readonly status: "connecting" | "connected" | "disconnected"
  readonly botId: string | null
  readonly exit: boolean
  readonly pool: PoolView | null
  readonly busy: boolean
  readonly failure: string | null
}

const INITIAL: PoolState = {
  status: "connecting",
  botId: null,
  exit: false,
  pool: null,
  busy: false,
  failure: null,
}

export class PoolSession {
  private state: PoolState = INITIAL
  private stream: ConnectorPanelStream | undefined
  private readonly listeners = new Set<() => void>()

  constructor(private readonly open: () => ConnectorPanelStream) {
    this.connect()
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getSnapshot = (): PoolState => this.state

  connect(): void {
    this.stream?.dispose()
    const stream = this.open()
    this.stream = stream
    this.set({ ...INITIAL, pool: this.state.pool, botId: this.state.botId, exit: this.state.exit })
    void this.follow(stream)
  }

  act(command: PoolCommand): void {
    if (this.state.status !== "connected" || this.state.busy) return
    this.set({ busy: true, failure: null })
    this.stream?.send({ ...command })
  }

  dispose(): void {
    const stream = this.stream
    this.stream = undefined
    this.listeners.clear()
    stream?.dispose()
  }

  private async follow(stream: ConnectorPanelStream): Promise<void> {
    let failure: string | null = null
    try {
      for await (const item of stream) {
        if (this.stream !== stream) return
        this.receive(item as PoolDown)
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (this.stream === stream) this.set({ status: "disconnected", busy: false, failure })
  }

  private receive(item: PoolDown): void {
    switch (item.type) {
      case "pool":
        this.set({ status: "connected", botId: item.botId, exit: item.exit, pool: item.pool })
        return
      case "done":
        this.set({ busy: false })
        return
      case "failed":
        this.set({ busy: false, failure: item.message })
        return
    }
  }

  private set(change: Partial<PoolState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of [...this.listeners]) listener()
  }
}
