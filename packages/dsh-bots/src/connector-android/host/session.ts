import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import { type DeviceSession, screenshotTool } from "../../android-device"
import { FrameMemory, type RpcClientDeps, readVmUser } from "../../vm-agent"
import { connectAgent } from "./agent/connect"
import { botContextOf } from "./run"
import { ANDROID_WORDING } from "./wording"

export function androidAttachment(deps: RpcClientDeps): ConnectorAttachmentSource<DeviceSession> {
  return {
    async open(context: ConnectorContext) {
      const { environment, signal } = botContextOf(context)
      const user = await readVmUser(environment, signal)
      const connection = await connectAgent(environment, user, signal, deps)
      return {
        value: {
          device: connection.device,
          frames: new FrameMemory(screenshotTool(ANDROID_WORDING)),
        },
        ended: connection.ended,
        async dispose() {
          connection.close()
        },
      }
    },
  }
}
