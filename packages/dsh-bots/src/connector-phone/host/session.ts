import type { ConnectorAttachmentSource } from "@loutres/dsh-connectors/contract"
import {
  type AndroidDevice,
  createStillFeed,
  type DeviceSession,
  type ScreenClock,
  screenshotTool,
} from "../../android-device"
import { FrameMemory } from "../../vm-agent"
import type { PhoneDesk } from "./desk"
import { PHONE_WORDING } from "./wording"

export function deviceOfBot(desk: Pick<PhoneDesk, "look" | "use">, botId: string): AndroidDevice {
  let known: string | undefined
  const onSame = <T>(signal: AbortSignal, work: (device: AndroidDevice) => Promise<T>) =>
    desk.use(botId, signal, async ({ device, epoch }) => {
      if (epoch !== known) {
        throw new Error("the connection to the phone changed during this call; look at it again")
      }
      return work(device)
    })
  return {
    status: (signal) => desk.look(botId, signal),
    start: (signal) =>
      desk.use(botId, signal, async ({ device, epoch }) => {
        const progress = await device.start(signal)
        const started = progress.started || (known !== undefined && known !== epoch)
        known = epoch
        return { state: progress.state, started }
      }),
    tree: (query, signal) => onSame(signal, (device) => device.tree(query, signal)),
    find: (query, signal) => onSame(signal, (device) => device.find(query, signal)),
    input: (input, signal) => onSame(signal, (device) => device.input(input, signal)),
    screenshot: (signal) => onSame(signal, (device) => device.screenshot(signal)),
    launch: (name, signal) => onSame(signal, (device) => device.launch(name, signal)),
    install: (path, signal) => onSame(signal, (device) => device.install(path, signal)),
  }
}

export function phoneAttachment(
  desk: PhoneDesk,
  clock: ScreenClock,
): ConnectorAttachmentSource<DeviceSession> {
  return {
    async open({ target }) {
      return {
        value: {
          device: deviceOfBot(desk, target.id),
          frames: new FrameMemory(screenshotTool(PHONE_WORDING)),
          screen: createStillFeed({ still: (signal) => desk.still(target.id, signal) }, clock),
        },
        async dispose() {},
      }
    },
  }
}
