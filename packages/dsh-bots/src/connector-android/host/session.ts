import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import { FrameMemory, type RpcClientDeps, readVmUser } from "../../vm-agent"
import { ANDROID_SCREENSHOT_TOOL } from "../shared/connector"
import { connectAgent } from "./agent/connect"
import type { AndroidDevice } from "./device/contract"
import { botContextOf } from "./run"

export interface AndroidSession {
  readonly device: AndroidDevice
  readonly frames: FrameMemory
}

export function androidAttachment(deps: RpcClientDeps): ConnectorAttachmentSource<AndroidSession> {
  return {
    async open(context: ConnectorContext) {
      const { environment, signal } = botContextOf(context)
      const user = await readVmUser(environment, signal)
      const connection = await connectAgent(environment, user, signal, deps)
      return {
        value: { device: connection.device, frames: new FrameMemory(ANDROID_SCREENSHOT_TOOL) },
        ended: connection.ended,
        async dispose() {
          connection.close()
        },
      }
    },
  }
}
