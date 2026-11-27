import type { BotSettingsArea } from "../../../settings-contract"
import type { BotChannelText } from "../../../shared/channels"
import { type BotSettingItemShape, settingValue } from "../../../shared/settings"
import { type BotToolExecution, parseToolExecution } from "../../../shared/tool-execution"
import { APPLIED, BOT_SETTINGS_PLACE, placeIn, refused, unknownKey } from "./common"

export interface ToolsAreaDeps {
  toolExecution(botId: string): BotToolExecution
  configure(botId: string, toolExecution: BotToolExecution): Promise<unknown>
}

const LABEL: BotChannelText = { en: "Tools", ja: "ツール" }

const EXECUTION_NAMES: Readonly<Record<BotToolExecution, BotChannelText>> = {
  native: { en: "Direct calls (native)", ja: "直接呼び出し（native）" },
  ptc: { en: "Programs (PTC)", ja: "プログラム（PTC）" },
}

const EXECUTION: BotSettingItemShape = {
  kind: "choice",
  choices: (["native", "ptc"] as const).map((value) => ({
    value,
    label: EXECUTION_NAMES[value],
  })),
}

const EXECUTION_NOTE =
  "How you call your tools: native calls each tool directly; ptc lets you call only run_code, and your TypeScript program calls the other tools. A change applies to sessions started after it; a running session keeps its way until DSH restarts."

export function createToolsArea(deps: ToolsAreaDeps): BotSettingsArea {
  return {
    id: "tools",
    label: LABEL,
    location: placeIn(BOT_SETTINGS_PLACE, LABEL),
    async entries(botId) {
      return [
        {
          key: "execution",
          label: { en: "Tool execution", ja: "ツールの実行方式" },
          agentNote: EXECUTION_NOTE,
          value: settingValue(EXECUTION, deps.toolExecution(botId)),
          accepts: EXECUTION,
          change: "approve",
        },
      ]
    },
    implied: () => [],
    async apply(botId, changes) {
      const unknown = unknownKey(changes, ["execution"])
      if (unknown !== undefined) return unknown
      try {
        for (const { value } of changes) await deps.configure(botId, parseToolExecution(value))
        return APPLIED
      } catch (error) {
        return refused(error)
      }
    },
  }
}
