import type { DeviceWording } from "../../android-device"
import type { HandoffWording } from "../../handoff"
import { PHONE_CONNECTOR_ID } from "../shared/connector"

export const PHONE_WORDING: DeviceWording = {
  prefix: PHONE_CONNECTOR_ID,
  name: "the phone",
  screen: "phone",
  owned: "the bot's phone",
  started:
    "Note: the connection to the phone is a new one, so earlier element ids and screenshots no longer count.",
}

export const PHONE_HANDOFF: HandoffWording = {
  thing: PHONE_WORDING.name,
  requestTool: "phone_request_handoff",
  operating: { en: "A person is operating this phone", ja: "人がこの端末を操作しています" },
  waiting: {
    en: "The bot waits for a person to take over this phone",
    ja: "ボットは人がこの端末を引き継ぐのを待っています",
  },
  idle: { en: "The bot is operating this phone", ja: "ボットがこの端末を操作しています" },
}
