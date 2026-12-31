import type { BotEnvironmentMinimum } from "@loutres/dsh-bot-core"
import type { ConnectorDefinition, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import { type DeviceSession, screenStream } from "../../android-device"
import { ANDROID_CONNECTOR_ID } from "../shared/connector"
import { type AndroidAttachmentDeps, androidAttachment } from "./session"
import { ANDROID_SETTINGS } from "./settings"
import { androidTools } from "./tools"
import type { VmSourceFile } from "./vm/files"
import { createAndroidPreparation } from "./vm/preparation"

export const ANDROID_MINIMUM_SPEC: BotEnvironmentMinimum = {
  cpus: 4,
  memoryMiB: 8192,
  diskGiB: 32,
}

const BOOT_TIMEOUT_MS = 10 * 60_000

export interface AndroidConnectorDeps extends AndroidAttachmentDeps {
  readonly sources: readonly VmSourceFile[]
  readonly icon: ConnectorIcon
}

export function createAndroidConnector(
  deps: AndroidConnectorDeps,
): ConnectorDefinition<unknown, DeviceSession> {
  return {
    id: ANDROID_CONNECTOR_ID,
    name: { en: "Android", ja: "Android" },
    description: {
      en: "An Android emulator with Google Play in the bot's VM, which the bot reads as screen elements and operates with touch and keys. Needs nested virtualization (KVM) in the VM.",
      ja: "ボットの VM の中の、Google Play 入りの Android エミュレータ。ボットは画面要素で読み、タップとキーで操作します。VM の中で入れ子の仮想化（KVM）が使える必要があります。",
    },
    icon: deps.icon,
    requires: { capabilities: ["bot.environment"], targetKinds: ["bot"] },
    sessions: { bot: "bot" },
    settings: ANDROID_SETTINGS,
    preparation: {
      ...createAndroidPreparation(deps),
      hint: {
        en: "The first preparation downloads more than 2 GB; the bot's other connectors wait for it.",
        ja: "初めての準備では 2 GB 以上をダウンロードします。その間、このボットのほかのコネクターの準備は待ちます。",
      },
    },
    attachment: androidAttachment(deps),
    panel: {
      title: { en: "Android", ja: "Android" },
      icon: deps.icon,
      presentation: "popover",
      streams: [screenStream(deps.control)],
    },
    status: {
      read: (target) => (target.kind === "bot" ? deps.control.status(target.id) : undefined),
      subscribe: (listener) => deps.control.subscribe((id) => listener({ kind: "bot", id })),
    },
    tools: androidTools({
      control: deps.control,
      deadline: deps.deadline,
      now: deps.clock.now,
      bootDeadline: () => deps.deadline(BOOT_TIMEOUT_MS),
    }),
  }
}
