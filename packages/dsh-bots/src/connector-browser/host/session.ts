import type { VaultKit } from "@loutres/dsh-bot-core"
import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import type { McpClientDeps } from "@loutres/dsh-connectors/mcp"
import { readVmUser } from "../../vm-agent"
import type { GeneratedServer } from "./catalog"
import type { BrowserConnections } from "./connections"
import { type McpServer, startServer } from "./mcp/server"
import { botContextOf } from "./run"
import { type PasskeySlot, passkeySlot } from "./vault/passkeys"

export interface BrowserAttachment {
  readonly mcp: McpServer
  readonly passkeys: PasskeySlot
}

export interface BrowserSessionDeps extends McpClientDeps {
  readonly generated: GeneratedServer
  readonly connections: BrowserConnections
  readonly kit: VaultKit
}

export function browserAttachment(
  deps: BrowserSessionDeps,
): ConnectorAttachmentSource<BrowserAttachment> {
  return {
    async open(raw: ConnectorContext) {
      const context = botContextOf(raw)
      const user = await readVmUser(context.environment, context.signal)
      const server = await startServer(
        context.environment,
        user,
        deps.generated.arguments,
        context.signal,
        deps,
      )
      deps.connections.connected(context.subject.id)
      const passkeys = passkeySlot({
        environment: context.environment,
        signal: context.signal,
        kit: deps.kit,
        deadline: deps.deadline,
      })
      return {
        value: { mcp: server, passkeys },
        ended: server.ended,
        async dispose() {
          passkeys.release()
          server.close()
        },
      }
    },
  }
}
