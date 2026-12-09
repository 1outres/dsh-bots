import type {
  BotChannelCapabilities,
  BotChannelConnection,
  BotChannelOutput,
  BotOutboundFile,
} from "../../channel-contract"
import { createKeyedSerial } from "../serial"
import { carries } from "./capabilities"
import { type ChannelTargets, targetsChannel } from "./targets"
import type { UndeliveredReport } from "./undelivered"

export interface ChannelOutlet {
  readonly channelId: string
  readonly capabilities: BotChannelCapabilities
  readonly connection: BotChannelConnection
}

export type FileDelivery =
  | { readonly channelId: string; readonly outcome: "sent" }
  | { readonly channelId: string; readonly outcome: "too-large"; readonly limit: number }
  | { readonly channelId: string; readonly outcome: "failed"; readonly message: string }

export interface ChannelOutlets {
  attach(botId: string, outlet: ChannelOutlet, signal: AbortSignal): void
  publish(botId: string, output: BotChannelOutput): void
  publishTo(botId: string, channelId: string, output: BotChannelOutput): void
  publishTargets(botId: string, targets: ChannelTargets, output: BotChannelOutput): void
  fileTargets(
    botId: string,
    targets: ChannelTargets,
  ): readonly { readonly channelId: string; readonly maxBytes: number }[]
  sendFile(
    botId: string,
    targets: ChannelTargets,
    file: BotOutboundFile,
  ): Promise<readonly FileDelivery[]>
}

interface Attached {
  readonly botId: string
  readonly outlet: ChannelOutlet
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface ChannelOutletsDeps {
  warn(message: string): void
  undelivered(report: UndeliveredReport): void
  now(): number
}

export function createChannelOutlets(deps: ChannelOutletsDeps): ChannelOutlets {
  const attached = new Set<Attached>()
  const of = (botId: string) => [...attached].filter((entry) => entry.botId === botId)

  const targeted = (botId: string, targets: ChannelTargets) =>
    [...attached].filter(
      (entry) => entry.botId === botId && targetsChannel(targets, entry.outlet.channelId),
    )

  const lines = createKeyedSerial<Attached>()
  const enqueue = (entry: Attached, output: BotChannelOutput): Promise<void> =>
    lines.run(entry, async () => {
      if (!attached.has(entry)) throw new Error("the connection closed")
      return entry.outlet.connection.receive(output)
    })

  const note = (entry: Attached, output: BotChannelOutput, message: string) =>
    deps.undelivered({
      botId: entry.botId,
      channelId: entry.outlet.channelId,
      output,
      message,
      at: deps.now(),
    })

  const deliver = (entry: Attached, output: BotChannelOutput) => {
    if (!carries(entry.outlet.capabilities, output)) return
    enqueue(entry, output).catch((error: unknown) => {
      if (!attached.has(entry)) return
      const message = messageOf(error)
      deps.warn(
        `bot-core: channel "${entry.outlet.channelId}" of bot "${entry.botId}" could not show a ${output.kind}: ${message}`,
      )
      note(entry, output, message)
    })
  }

  const sendTo = (
    entry: Attached,
    files: { readonly maxBytes: number },
    file: BotOutboundFile,
  ): Promise<FileDelivery> => {
    const output: BotChannelOutput = { kind: "file", file }
    const { channelId } = entry.outlet
    if (file.data.byteLength > files.maxBytes) {
      note(entry, output, `larger than the channel's ${files.maxBytes} byte limit`)
      return Promise.resolve({ channelId, outcome: "too-large", limit: files.maxBytes })
    }
    const queued = enqueue(entry, output)
    queued.catch((error: unknown) => note(entry, output, messageOf(error)))
    return queued.then(
      (): FileDelivery => ({ channelId, outcome: "sent" }),
      (error: unknown): FileDelivery => ({
        channelId,
        outcome: "failed",
        message: messageOf(error),
      }),
    )
  }

  return {
    attach(botId, outlet, signal) {
      if (signal.aborted) return
      const entry: Attached = { botId, outlet }
      attached.add(entry)
      signal.addEventListener("abort", () => attached.delete(entry), { once: true })
    },
    publish(botId, output) {
      for (const entry of of(botId)) deliver(entry, output)
    },
    publishTo(botId, channelId, output) {
      for (const entry of of(botId)) {
        if (entry.outlet.channelId === channelId) deliver(entry, output)
      }
    },
    publishTargets(botId, targets, output) {
      for (const entry of targeted(botId, targets)) deliver(entry, output)
    },
    fileTargets(botId, targets) {
      return targeted(botId, targets).flatMap((entry) => {
        const files = entry.outlet.capabilities.files
        return files === undefined
          ? []
          : [{ channelId: entry.outlet.channelId, maxBytes: files.maxBytes }]
      })
    },
    sendFile(botId, targets, file) {
      return Promise.all(
        targeted(botId, targets).flatMap((entry) => {
          const files = entry.outlet.capabilities.files
          return files === undefined ? [] : [sendTo(entry, files, file)]
        }),
      )
    },
  }
}
