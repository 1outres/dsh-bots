import type { BotEnvironmentProcess } from "../connector-contract"
import { McpUnavailableError } from "./client"
import { createMessageQueue } from "./messages"
import { McpProtocolError } from "./protocol"
import type { McpTransport } from "./transport"

const NEWLINE = 0x0a

export interface StdioTransportOptions {
  readonly maxLineBytes: number
}

export function createStdioTransport(
  process: Pick<BotEnvironmentProcess, "stdin" | "stdout">,
  options: StdioTransportOptions,
): McpTransport {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const queue = createMessageQueue<unknown>()
  let closed = false

  const parseLine = (line: Uint8Array): unknown => {
    try {
      return JSON.parse(decoder.decode(line))
    } catch {
      throw new McpProtocolError("a line that is not JSON")
    }
  }

  const pump = async () => {
    let buffer = new Uint8Array(0)
    try {
      for await (const chunk of process.stdout) {
        const joined = new Uint8Array(buffer.byteLength + chunk.byteLength)
        joined.set(buffer)
        joined.set(chunk, buffer.byteLength)
        buffer = joined
        let start = 0
        for (
          let index = buffer.indexOf(NEWLINE);
          index >= 0;
          index = buffer.indexOf(NEWLINE, start)
        ) {
          queue.push(parseLine(buffer.subarray(start, index)))
          start = index + 1
        }
        buffer = buffer.slice(start)
        if (buffer.byteLength > options.maxLineBytes) {
          throw new McpProtocolError(`a line longer than ${options.maxLineBytes} bytes`)
        }
      }
      queue.close(new McpUnavailableError("its process ended"))
    } catch (error) {
      queue.close(error instanceof Error ? error : new McpUnavailableError(String(error)))
    }
  }

  void pump()

  return {
    received: queue.received,
    async send(message) {
      await process.stdin.write(encoder.encode(`${JSON.stringify(message)}\n`))
    },
    async close() {
      if (closed) return
      closed = true
      queue.close(new McpUnavailableError("the connection was closed"))
      await process.stdin.end()
    },
  }
}
