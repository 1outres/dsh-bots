import type { McpOutgoingMessage } from "./protocol"

export interface McpTransport {
  send(message: McpOutgoingMessage): Promise<void>
  readonly received: AsyncIterable<unknown>
  close(): Promise<void>
}
