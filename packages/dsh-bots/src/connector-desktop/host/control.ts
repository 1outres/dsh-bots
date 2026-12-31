import { type HandoffWording, HumanControl } from "../../handoff"

export type {
  ConnectorRequest,
  ControlChange,
  Controller as DesktopController,
  ControlNotice as DesktopNotice,
  ControlReturn,
  ControlView as DesktopControlView,
  ViewerControl,
  ViewerId,
} from "../../handoff"

export const DESKTOP_HANDOFF: HandoffWording = {
  thing: "the desktop",
  requestTool: "desktop_request_handoff",
  operating: {
    en: "A person is operating this desktop",
    ja: "人がこのデスクトップを操作しています",
  },
  waiting: {
    en: "The bot waits for a person to take over this desktop",
    ja: "ボットは人がこのデスクトップを引き継ぐのを待っています",
  },
  idle: {
    en: "The bot is operating this desktop",
    ja: "ボットがこのデスクトップを操作しています",
  },
}

export class DesktopControl extends HumanControl {
  constructor(now: () => number) {
    super(now, DESKTOP_HANDOFF)
  }
}
