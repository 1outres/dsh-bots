import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import type { DesktopAgent } from "./agent/client"
import { connectAgent } from "./agent/connect"
import type { RpcClientDeps } from "./agent/rpc"
import type { DesktopControl } from "./control"
import { FrameMemory } from "./frame"
import { botContextOf } from "./run"
import { readVmUser } from "./vm/commands"

export interface DesktopSession {
  readonly agent: DesktopAgent
  readonly frames: FrameMemory
}

export interface DesktopAttachmentDeps extends RpcClientDeps {
  readonly control: DesktopControl
}

export function desktopAttachment(
  deps: DesktopAttachmentDeps,
): ConnectorAttachmentSource<DesktopSession> {
  return {
    async open(context: ConnectorContext) {
      const bot = botContextOf(context)
      const user = await readVmUser(bot.environment, bot.signal)
      const connection = await connectAgent(bot.environment, user, bot.signal, deps)
      deps.control.connected(bot.subject.id)
      return {
        value: { agent: connection.agent, frames: new FrameMemory() },
        ended: connection.ended,
        async dispose() {
          connection.close()
        },
      }
    },
  }
}
