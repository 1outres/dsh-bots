import { describe, expect, it } from "vitest"
import { createToolsArea } from "../src/host/settings/areas/tools"
import type { BotToolExecution } from "../src/shared/tool-execution"

function setup(refusal?: string) {
  let stored: BotToolExecution = "native"
  const configured: BotToolExecution[] = []
  const area = createToolsArea({
    toolExecution: () => stored,
    configure: async (_botId, toolExecution) => {
      if (refusal !== undefined) throw new Error(refusal)
      configured.push(toolExecution)
      stored = toolExecution
    },
  })
  return { area, configured }
}

describe("tools settings area", () => {
  it("describes the tool execution as a choice the owner approves", async () => {
    const { area } = setup()
    expect(area.id).toBe("tools")
    expect(area.location).toEqual({ en: "Bot settings > Tools", ja: "ボットの設定 > ツール" })
    const [entry] = await area.entries("a", new AbortController().signal)
    expect(entry).toMatchObject({
      key: "execution",
      label: { en: "Tool execution", ja: "ツールの実行方式" },
      value: {
        raw: "native",
        shown: { en: "Direct calls (native)", ja: "直接呼び出し（native）" },
      },
      accepts: {
        kind: "choice",
        choices: [
          { value: "native", label: { en: "Direct calls (native)", ja: "直接呼び出し（native）" } },
          { value: "ptc", label: { en: "Programs (PTC)", ja: "プログラム（PTC）" } },
        ],
      },
      change: "approve",
    })
    expect(entry?.agentNote).toContain("run_code")
  })

  it("applies a change through the preset's configuration and reports its refusal", async () => {
    const { area, configured } = setup()
    expect(await area.apply("a", [{ key: "execution", value: "ptc" }])).toEqual({ applied: true })
    expect(configured).toEqual(["ptc"])
    expect(await area.apply("a", [{ key: "other", value: "ptc" }])).toMatchObject({
      applied: false,
    })
    expect(await area.apply("a", [{ key: "execution", value: "remote" }])).toMatchObject({
      applied: false,
    })
    const refusing = setup("the bot VM has no PTC bootstrap")
    expect(await refusing.area.apply("a", [{ key: "execution", value: "ptc" }])).toEqual({
      applied: false,
      reason: { en: "the bot VM has no PTC bootstrap" },
    })
  })
})
