import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import { FrameMemory, type RpcClientDeps, readVmUser } from "../../vm-agent"
import { DESKTOP_SCREENSHOT_TOOL } from "../shared/connector"
import type { DesktopAgent } from "./agent/client"
import { connectAgent } from "./agent/connect"
import type { DesktopControl } from "./control"
import { botContextOf } from "./run"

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
        value: { agent: connection.agent, frames: new FrameMemory(DESKTOP_SCREENSHOT_TOOL) },
        ended: connection.ended,
        async dispose() {
          connection.close()
        },
      }
    },
  }
}
