import { type McpOutgoingMessage, parseServerMessage } from "./protocol"
import type { McpTransport } from "./transport"

export interface McpClientDeps {
  deadline(ms: number): AbortSignal
  onNotification?(method: string): void
}

export interface McpRequestOptions {
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

export interface McpClient {
  request(method: string, params: object, options: McpRequestOptions): Promise<unknown>
  notify(method: string, params?: object): Promise<void>
  readonly closed: Promise<void>
}

export class McpCallError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
    this.name = "McpCallError"
  }
}

export class McpUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`the MCP server is not reachable: ${reason}`)
    this.name = "McpUnavailableError"
  }
}

const METHOD_NOT_FOUND = -32601

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
}

export function createMcpClient(transport: McpTransport, deps: McpClientDeps): McpClient {
  const pending = new Map<number, Pending>()
  let nextId = 1
  let failure: Error | undefined

  const failAll = (error: Error) => {
    failure ??= error
    for (const entry of pending.values()) entry.reject(failure)
    pending.clear()
  }

  const answerRequest = (id: number | string, method: string) => {
    const answer: McpOutgoingMessage =
      method === "ping"
        ? { jsonrpc: "2.0", id, result: {} }
        : {
            jsonrpc: "2.0",
            id,
            error: { code: METHOD_NOT_FOUND, message: `${method} is not supported` },
          }
    void transport.send(answer).catch(() => {})
  }

  const receive = (value: unknown) => {
    const message = parseServerMessage(value)
    if (message.kind === "notification") {
      deps.onNotification?.(message.method)
      return
    }
    if (message.kind === "request") {
      answerRequest(message.id, message.method)
      return
    }
    const entry = pending.get(message.id)
    if (entry === undefined) return
    pending.delete(message.id)
    if (message.error !== undefined) {
      entry.reject(new McpCallError(message.error.code, message.error.message))
    } else {
      entry.resolve(message.result)
    }
  }

  const read = async () => {
    for await (const message of transport.received) receive(message)
    throw new McpUnavailableError("the connection ended")
  }

  const closed = read().catch((error: unknown) => {
    failAll(error instanceof Error ? error : new McpUnavailableError(String(error)))
  })

  return {
    closed,
    async notify(method, params) {
      if (failure !== undefined) throw failure
      await transport.send(
        params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params },
      )
    },
    async request(method, params, options) {
      if (failure !== undefined) throw failure
      const id = nextId++
      const deadline = deps.deadline(options.timeoutMs)
      const signal =
        options.signal === undefined ? deadline : AbortSignal.any([deadline, options.signal])
      const answer = new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject })
        signal.addEventListener(
          "abort",
          () => {
            if (!pending.delete(id)) return
            const reason = deadline.aborted
              ? `${method} took longer than ${options.timeoutMs} ms`
              : "cancelled"
            void transport
              .send({
                jsonrpc: "2.0",
                method: "notifications/cancelled",
                params: { requestId: id, reason },
              })
              .catch(() => {})
            reject(
              deadline.aborted
                ? new McpUnavailableError(reason)
                : signal.reason instanceof Error
                  ? signal.reason
                  : new Error(reason),
            )
          },
          { once: true },
        )
      })
      try {
        await transport.send({ jsonrpc: "2.0", id, method, params })
      } catch (error) {
        pending.delete(id)
        throw error instanceof Error ? error : new McpUnavailableError(String(error))
      }
      return answer
    },
  }
}
