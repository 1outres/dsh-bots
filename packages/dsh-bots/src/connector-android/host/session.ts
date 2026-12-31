import type { ConnectorAttachmentSource, ConnectorContext } from "@loutres/dsh-connectors/contract"
import {
  createScreenSource,
  createStillFeed,
  type DeviceSession,
  forgetOnReturn,
  guardedDevice,
  personDevice,
  requireBotInControl,
  type ScreenClock,
  screenshotTool,
} from "../../android-device"
import type { HumanControl } from "../../handoff"
import { FrameMemory, type RpcClientDeps, readVmUser } from "../../vm-agent"
import { connectAgent } from "./agent/connect"
import { botContextOf } from "./run"
import { ANDROID_WORDING } from "./wording"

export interface AndroidAttachmentDeps extends RpcClientDeps {
  readonly clock: ScreenClock
  readonly control: HumanControl
}

export function androidAttachment(
  deps: AndroidAttachmentDeps,
): ConnectorAttachmentSource<DeviceSession> {
  return {
    async open(context: ConnectorContext) {
      const { environment, signal } = botContextOf(context)
      const user = await readVmUser(environment, signal)
      const connection = await connectAgent(environment, user, signal, deps)
      const botId = context.target.id
      const { control } = deps
      const frames = new FrameMemory(screenshotTool(ANDROID_WORDING))
      const off = forgetOnReturn(frames, control, botId)
      return {
        value: {
          device: guardedDevice(connection.device, () =>
            requireBotInControl(control, botId, ANDROID_WORDING),
          ),
          frames,
          person: personDevice(connection.device, connection.interrupter),
          screen: createStillFeed(
            createScreenSource(connection.stills, connection.outlines, () => deps.clock.now()),
            deps.clock,
          ),
        },
        ended: connection.ended,
        async dispose() {
          off()
          connection.close()
        },
      }
    },
  }
}
