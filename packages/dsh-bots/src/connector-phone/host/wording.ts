import type { DeviceWording } from "../../android-device"
import { PHONE_CONNECTOR_ID } from "../shared/connector"

export const PHONE_WORDING: DeviceWording = {
  prefix: PHONE_CONNECTOR_ID,
  name: "the phone",
  screen: "phone",
  owned: "the bot's phone",
  started:
    "Note: the connection to the phone is a new one, so earlier element ids and screenshots no longer count.",
}
