import type { ConnectorDefinition, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import { type DeviceSession, type ScreenClock, screenStream } from "../../android-device"
import { PHONE_CONNECTOR_ID } from "../shared/connector"
import { phoneAttachment } from "./session"
import { phoneStatus } from "./status"
import { poolStream } from "./stream"
import { type PhoneToolsDeps, phoneTools } from "./tools"

export interface PhoneConnectorDeps extends PhoneToolsDeps {
  readonly icon: ConnectorIcon
  readonly clock: ScreenClock
}

export function createPhoneConnector(
  deps: PhoneConnectorDeps,
): ConnectorDefinition<unknown, DeviceSession> {
  return {
    id: PHONE_CONNECTOR_ID,
    name: { en: "Phone", ja: "実機スマートフォン" },
    description: {
      en: "A real Android phone connected to the DSH Host, lent to one bot at a time. Turn it on, then lend a phone in the Phone panel or let the bot ask for one. Off, the phone goes offline but stays the bot's.",
      ja: "DSH のホストにつないだ Android の実機を、一度に 1 つのボットへ貸します。オンにしてから「実機」パネルで割り当てるか、ボットの依頼を承認してください。オフにすると端末の通信は止まりますが、割り当てとデータは残ります。",
    },
    icon: deps.icon,
    requires: { capabilities: ["bot.environment"], targetKinds: ["bot"] },
    sessions: { bot: "bot" },
    attachment: phoneAttachment(deps.desk, deps.clock),
    tools: phoneTools(deps),
    panel: {
      title: { en: "Phone", ja: "実機" },
      icon: deps.icon,
      presentation: "popover",
      streams: [screenStream(), poolStream(deps.desk)],
    },
    status: phoneStatus(deps.desk),
  }
}
