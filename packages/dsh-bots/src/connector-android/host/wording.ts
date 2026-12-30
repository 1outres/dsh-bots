import type { DeviceWording } from "../../android-device"
import { ANDROID_CONNECTOR_ID } from "../shared/connector"

export const ANDROID_WORDING: DeviceWording = {
  prefix: ANDROID_CONNECTOR_ID,
  name: "Android",
  screen: "Android",
  owned: "the bot's Android",
  started:
    "Note: Android was stopped and has been started for this call. Earlier element ids and screenshots no longer count.",
}
