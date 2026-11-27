import { useState } from "react"
import type { BotToolExecution } from "../../shared/tool-execution"
import { type Choice, Group, Row, Segmented } from "../ui"
import { failureText } from "./failure-text"
import type { SettingsSectionProps } from "./sections"

export interface ToolsSectionDeps {
  setToolExecution(id: string, toolExecution: BotToolExecution): Promise<void>
}

export function ToolsSection({
  t,
  bot,
  setToolExecution,
}: SettingsSectionProps & ToolsSectionDeps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const choices: readonly Choice<BotToolExecution>[] = [
    { value: "native", label: t("tools.execution.native") },
    { value: "ptc", label: t("tools.execution.ptc") },
  ]
  const pick = (toolExecution: BotToolExecution) => {
    if (toolExecution === bot.toolExecution) return
    setSaving(true)
    void setToolExecution(bot.id, toolExecution).then(
      () => {
        setSaving(false)
        setError(null)
      },
      (cause: unknown) => {
        setSaving(false)
        setError(failureText(t, cause))
      },
    )
  }
  return (
    <div className="dshb-settings-groups" data-dshb-tools="">
      <Group>
        <Row
          label={t("tools.execution")}
          meta={error ?? undefined}
          metaTone={error === null ? undefined : "danger"}
          trailing={
            <Segmented
              value={bot.toolExecution}
              choices={choices}
              onChange={pick}
              label={t("tools.execution")}
              disabled={saving}
              marks={{ "data-dshb-tools-execution": "" }}
            />
          }
        />
      </Group>
    </div>
  )
}
