import { type ConnectorStream, connectorStream } from "@loutres/dsh-connectors/contract"
import type { HumanControl } from "../../handoff"
import type { DeviceSession } from "../session"
import type { ScreenDown, ScreenUp } from "./contract"
import { PersonSeat } from "./person"
import { parseScreenUp, SCREEN_STREAM } from "./protocol"

class Outbox {
  private readonly items: ScreenDown[] = []
  private wake: () => void = () => {}

  push(item: ScreenDown): void {
    this.items.push(item)
    this.wake()
  }

  shift(): ScreenDown | undefined {
    return this.items.shift()
  }

  stir(): void {
    this.wake()
  }

  waiting(): Promise<undefined> {
    return new Promise((resolve) => {
      this.wake = () => resolve(undefined)
    })
  }
}

interface ScreenRun {
  readonly botId: string
  readonly session: DeviceSession
  readonly control: HumanControl
  readonly uplink: AsyncIterable<ScreenUp>
  readonly signal: AbortSignal
}

async function* operated(run: ScreenRun): AsyncGenerator<ScreenDown> {
  const { session, signal } = run
  const outbox = new Outbox()
  const ending = new AbortController()
  let failure: { readonly error: unknown } | undefined
  const seat = new PersonSeat({
    botId: run.botId,
    control: run.control,
    device: session.person,
    nudge: () => session.screen.nudge(),
    tell: (item) => outbox.push(item),
  })
  const listening = async () => {
    for await (const item of run.uplink) seat.receive(item)
  }
  listening().catch((error: unknown) => {
    failure = { error }
    outbox.stir()
  })
  const stop = () => outbox.stir()
  signal.addEventListener("abort", stop, { once: true })
  const pictures = session.screen
    .watch(AbortSignal.any([signal, ending.signal]))
    [Symbol.asyncIterator]()
  let reading: Promise<IteratorResult<ScreenDown>> | undefined
  try {
    for (;;) {
      if (failure !== undefined) throw failure.error
      if (signal.aborted) return
      const item = outbox.shift()
      if (item !== undefined) {
        yield item
        continue
      }
      reading ??= pictures.next()
      const next = await Promise.race([reading, outbox.waiting()])
      if (next === undefined) continue
      reading = undefined
      if (next.done === true) return
      yield next.value
    }
  } finally {
    signal.removeEventListener("abort", stop)
    ending.abort()
    reading?.catch(() => undefined)
    await seat.leave()
    await pictures.return?.()
  }
}

export function screenStream(control: HumanControl): ConnectorStream<DeviceSession> {
  return connectorStream<ScreenUp, DeviceSession>({
    name: SCREEN_STREAM,
    parse: parseScreenUp,
    open: ({ target, attachment, uplink, signal }) =>
      operated({ botId: target.id, session: attachment, control, uplink, signal }),
  })
}
