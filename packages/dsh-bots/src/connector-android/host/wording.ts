import type { DeviceWording } from "../../android-device"
import type { HandoffWording } from "../../handoff"
import { ANDROID_CONNECTOR_ID } from "../shared/connector"

export const ANDROID_WORDING: DeviceWording = {
  prefix: ANDROID_CONNECTOR_ID,
  name: "Android",
  screen: "Android",
  owned: "the bot's Android",
  started:
    "Note: Android was stopped and has been started for this call. Earlier element ids and screenshots no longer count.",
}

export const ANDROID_HANDOFF: HandoffWording = {
  thing: ANDROID_WORDING.name,
  requestTool: "android_request_handoff",
  operating: {
    en: "A person is operating this Android",
    ja: "人がこの Android を操作しています",
  },
  waiting: {
    en: "The bot waits for a person to take over this Android",
    ja: "ボットは人がこの Android を引き継ぐのを待っています",
  },
  idle: {
    en: "The bot is operating this Android",
    ja: "ボットがこの Android を操作しています",
  },
}
