import type { ConnectorAttachmentSource } from "@loutres/dsh-connectors/contract"
import {
  type AndroidDevice,
  createScreenSource,
  createStillFeed,
  type DeviceSession,
  forgetOnReturn,
  guardedDevice,
  type PersonDevice,
  requireBotInControl,
  type ScreenClock,
  type SendInput,
  screenshotTool,
  typedByDevice,
} from "../../android-device"
import type { HumanControl } from "../../handoff"
import { FrameMemory } from "../../vm-agent"
import type { PhoneDesk } from "./desk"
import { PHONE_WORDING } from "./wording"

export function deviceOfBot(
  desk: Pick<PhoneDesk, "look" | "use">,
  botId: string,
  allowed: () => void,
): AndroidDevice {
  let known: string | undefined
  const onSame = <T>(signal: AbortSignal, work: (device: AndroidDevice) => Promise<T>) =>
    desk.use(botId, signal, async ({ device, epoch }) => {
      if (epoch !== known) {
        throw new Error("the connection to the phone changed during this call; look at it again")
      }
      return work(guardedDevice(device, allowed))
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
    clipboardGet: (limit, signal) =>
      onSame(signal, async (device) => {
        allowed()
        return device.clipboardGet(limit, signal)
      }),
    clipboardSet: (text, signal) => onSame(signal, (device) => device.clipboardSet(text, signal)),
  }
}

export function personOfBot(
  desk: Pick<PhoneDesk, "interrupt" | "use">,
  botId: string,
): PersonDevice {
  const whole = new AbortController().signal
  const input: SendInput = (what, gate) =>
    desk.use(botId, whole, async ({ device }) => {
      gate()
      await device.start(whole)
      gate()
      return device.input(what, whole)
    })
  return {
    interrupt: () => desk.interrupt(botId),
    start: () => desk.use(botId, whole, ({ device }) => device.start(whole)),
    input,
    text: typedByDevice(input),
  }
}

export interface PhoneAttachmentDeps {
  readonly desk: PhoneDesk
  readonly clock: ScreenClock
  readonly control: HumanControl
}

export function phoneAttachment({
  desk,
  clock,
  control,
}: PhoneAttachmentDeps): ConnectorAttachmentSource<DeviceSession> {
  return {
    async open({ target }) {
      const frames = new FrameMemory(screenshotTool(PHONE_WORDING))
      const off = forgetOnReturn(frames, control, target.id)
      return {
        value: {
          device: deviceOfBot(desk, target.id, () =>
            requireBotInControl(control, target.id, PHONE_WORDING),
          ),
          frames,
          person: personOfBot(desk, target.id),
          screen: createStillFeed(
            createScreenSource(
              { still: (signal) => desk.still(target.id, signal) },
              { outline: (signal) => desk.outline(target.id, signal) },
              () => clock.now(),
            ),
            clock,
          ),
        },
        async dispose() {
          off()
        },
      }
    },
  }
}
