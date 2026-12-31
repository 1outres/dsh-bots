import {
  type ConnectorJson,
  type ConnectorStream,
  connectorStream,
} from "@loutres/dsh-connectors/contract"
import type { DeviceSession } from "../../android-device"
import { POOL_STREAM } from "../shared/connector"
import { type PoolCommand, type PoolDown, parsePoolCommand } from "../shared/pool"
import type { PhoneDesk } from "./desk"

class Outbox {
  private readonly items: PoolDown[] = []
  private wake: () => void = () => {}

  push(item: PoolDown): void {
    this.items.push(item)
    this.wake()
  }

  async *until(signal: AbortSignal): AsyncIterable<PoolDown> {
    signal.addEventListener("abort", () => this.wake(), { once: true })
    while (!signal.aborted) {
      const item = this.items.shift()
      if (item !== undefined) {
        yield item
        continue
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
    }
  }
}

async function carryOut(
  desk: PhoneDesk,
  botId: string,
  commands: AsyncIterable<PoolCommand>,
  outbox: Outbox,
): Promise<void> {
  for await (const command of commands) {
    try {
      await desk.act(botId, command)
      outbox.push({ type: "done" })
    } catch (error) {
      outbox.push({
        type: "failed",
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

export function poolStream(desk: PhoneDesk): ConnectorStream<DeviceSession> {
  return connectorStream<PoolCommand, DeviceSession>({
    name: POOL_STREAM,
    parse: parsePoolCommand,
    async *open({ target, uplink, signal }): AsyncIterable<ConnectorJson> {
      const outbox = new Outbox()
      const ending = new AbortController()
      const show = () =>
        outbox.push({
          type: "pool",
          botId: target.id,
          exit: desk.usesExit(target.id),
          pool: desk.view(),
        })
      const off = desk.subscribe(show)
      let failure: { readonly error: unknown } | undefined
      const fail = (error: unknown) => {
        failure = { error }
        ending.abort()
      }
      show()
      void carryOut(desk, target.id, uplink, outbox).catch(fail)
      try {
        yield* outbox.until(AbortSignal.any([signal, ending.signal]))
        if (failure !== undefined && !signal.aborted) throw failure.error
      } finally {
        off()
      }
    },
  })
}
