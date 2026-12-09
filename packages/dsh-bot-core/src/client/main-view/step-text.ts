import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import type { LiveStep } from "./live-turn"
import type { ToolKind } from "./tool-kind"

const TOOL_KEYS = {
  web: "mainView.doing.web",
  session: "mainView.doing.session",
  note: "mainView.doing.note",
  schedule: "mainView.doing.schedule",
  question: "mainView.doing.question",
  search: "mainView.doing.search",
  read: "mainView.doing.read",
  bash: "mainView.doing.bash",
  write: "mainView.doing.write",
  edit: "mainView.doing.edit",
  code: "mainView.doing.code",
  other: "mainView.doing.other",
} as const satisfies Record<Exclude<ToolKind["kind"], "connector">, MessageKey>

export function toolText(t: Translate, tool: ToolKind): string {
  return tool.kind === "connector"
    ? t("mainView.doing.connector", { name: tool.name })
    : t(TOOL_KEYS[tool.kind])
}

export function stepText(t: Translate, step: LiveStep): string {
  switch (step.kind) {
    case "thinking":
      return t("mainView.doing.thinking")
    case "writing":
      return t("mainView.doing.writing")
    case "tool":
      return toolText(t, step.tool)
  }
}
