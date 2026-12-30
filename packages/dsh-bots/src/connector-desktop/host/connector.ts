import type { BotEnvironmentMinimum } from "@loutres/dsh-bot-core"
import type { ConnectorDefinition, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import type { RpcClientDeps } from "../../vm-agent"
import { DESKTOP_CONNECTOR_ID } from "../shared/connector"
import type { DesktopControl } from "./control"
import { screenStream } from "./screen/stream"
import { type DesktopSession, desktopAttachment } from "./session"
import { DESKTOP_SETTINGS } from "./settings"
import { desktopTools } from "./tools"
import type { VmSourceFile } from "./vm/files"
import { createDesktopPreparation } from "./vm/preparation"

export { DESKTOP_CONNECTOR_ID }

export const DESKTOP_MINIMUM_SPEC: BotEnvironmentMinimum = {
  cpus: 2,
  memoryMiB: 4096,
}

const DESKTOP_PANEL_ICON: ConnectorIcon = { kind: "builtin", name: "desktop" }

export interface DesktopConnectorDeps extends RpcClientDeps {
  readonly sources: readonly VmSourceFile[]
  readonly control: DesktopControl
  readonly icon: ConnectorIcon
  now(): number
}

export function createDesktopConnector(
  deps: DesktopConnectorDeps,
): ConnectorDefinition<unknown, DesktopSession> {
  return {
    id: DESKTOP_CONNECTOR_ID,
    name: { en: "Desktop", ja: "デスクトップ" },
    description: {
      en: "A desktop in the bot's VM (LibreOffice, Google Chrome, a terminal) that the bot reads through accessibility and operates with input.",
      ja: "ボットの VM のデスクトップ（LibreOffice、Google Chrome、端末）。ボットは画面要素ツリーで読み、入力で操作します。",
    },
    icon: deps.icon,
    requires: {
      capabilities: ["bot.environment", "bot.vault"],
      targetKinds: ["bot"],
    },
    sessions: { bot: "bot" },
    settings: DESKTOP_SETTINGS,
    preparation: {
      ...createDesktopPreparation({
        sources: deps.sources,
        deadline: deps.deadline,
        vaultKit: deps.vaultKit,
      }),
      hint: {
        en: "The first preparation can take several minutes in some VMs.",
        ja: "VM によっては、初めての準備に数分かかることがあります。",
      },
    },
    attachment: desktopAttachment({
      control: deps.control,
      deadline: deps.deadline,
      vaultKit: deps.vaultKit,
    }),
    tools: desktopTools({ control: deps.control, deadline: deps.deadline, now: deps.now }),
    panel: {
      title: { en: "Desktop", ja: "デスクトップ" },
      icon: DESKTOP_PANEL_ICON,
      presentation: "popover",
      streams: [screenStream(deps.control)],
    },
    status: {
      read: (target) => deps.control.status(target.id),
      subscribe: (listener) =>
        deps.control.subscribe((botId) => listener({ kind: "bot", id: botId })),
    },
  }
}
