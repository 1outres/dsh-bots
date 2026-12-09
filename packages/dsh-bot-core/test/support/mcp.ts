import type { BotEnvironmentProcess } from "../../src/connector-contract"
import type { McpOutgoingMessage } from "../../src/mcp/protocol"
import type { McpTransport } from "../../src/mcp/transport"

export const deadline = (ms: number) => AbortSignal.timeout(ms)

export function fakeTransport(answer?: (message: McpOutgoingMessage) => unknown) {
  const sent: McpOutgoingMessage[] = []
  const queue: unknown[] = []
  let wake: (() => void) | undefined
  let failure: Error | undefined
  let ended = false

  const push = (message: unknown) => {
    queue.push(message)
    wake?.()
    wake = undefined
  }

  const end = (error?: Error) => {
    failure = error
    ended = true
    wake?.()
    wake = undefined
  }

  const received: AsyncIterable<unknown> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()
          continue
        }
        if (ended) {
          if (failure !== undefined) throw failure
          return
        }
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    },
  }

  const transport: McpTransport = {
    async send(message) {
      sent.push(message)
      if (answer === undefined || !("method" in message)) return
      const id = "id" in message ? message.id : undefined
      if (id === undefined) return
      push({ jsonrpc: "2.0", id, ...(answer(message) as object) })
    },
    received,
    async close() {
      end()
    },
  }

  return { transport, sent, push, end }
}

export function fakeProcess() {
  const written: Uint8Array[] = []
  const queue: Uint8Array[] = []
  let wake: (() => void) | undefined
  let ended = false

  const push = (text: string) => {
    queue.push(new TextEncoder().encode(text))
    wake?.()
    wake = undefined
  }

  const end = () => {
    ended = true
    wake?.()
    wake = undefined
  }

  const process: BotEnvironmentProcess = {
    stdin: {
      async write(data) {
        written.push(data)
      },
      async end() {},
    },
    stdout: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const chunk = queue.shift()
          if (chunk !== undefined) {
            yield chunk
            continue
          }
          if (ended) return
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
    },
    stderr: () => "",
    done: new Promise(() => {}),
    terminate: end,
  }

  return { process, written, push, end }
}
