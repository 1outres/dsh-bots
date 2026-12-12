export const DSH_TOOL_VARIANTS = [
  "search",
  "read",
  "bash",
  "write",
  "edit",
  "code",
  "others",
] as const

export type DshToolVariant = (typeof DSH_TOOL_VARIANTS)[number]

const DSH_VARIANT_OF: Readonly<Record<string, DshToolVariant>> = {
  bash: "bash",
  pwsh: "bash",
  read: "read",
  read_image: "read",
  web_fetch: "read",
  web_search: "search",
  grep: "search",
  glob: "search",
  write: "write",
  edit: "edit",
  apply_patch: "edit",
  run_code: "code",
  cua_run_code: "code",
  cordis_package_inspect: "read",
  cordis_runtime_inspect: "read",
  cordis_run: "others",
  cordis_stop: "others",
  cordis_undefine: "others",
}

export function classifyTool(toolName: string): DshToolVariant {
  return DSH_VARIANT_OF[toolName] ?? "others"
}

export const BOT_TOOL_KINDS = ["web", "session", "note", "schedule", "question"] as const

export type BotToolKind = (typeof BOT_TOOL_KINDS)[number]

export type ToolKind =
  | { readonly kind: "connector"; readonly name: string }
  | { readonly kind: BotToolKind }
  | { readonly kind: Exclude<DshToolVariant, "others"> }
  | { readonly kind: "other" }

export interface ConnectorName {
  readonly id: string
  readonly name: string
}

const QUESTION_TOOL = "ask_user_question"
const WEB_TOOLS: ReadonlySet<string> = new Set(["web_search", "web_fetch"])

function botKindOf(toolName: string): BotToolKind | undefined {
  if (toolName === QUESTION_TOOL) return "question"
  if (WEB_TOOLS.has(toolName)) return "web"
  if (toolName.startsWith("session_")) return "session"
  if (toolName.startsWith("note_")) return "note"
  if (toolName.startsWith("schedule")) return "schedule"
  return undefined
}

function connectorOf(
  toolName: string,
  connectors: readonly ConnectorName[],
): ConnectorName | undefined {
  return connectors
    .filter((connector) => toolName.startsWith(`${connector.id}_`))
    .sort((a, b) => b.id.length - a.id.length)[0]
}

export function toolKindOf(toolName: string, connectors: readonly ConnectorName[]): ToolKind {
  const bot = botKindOf(toolName)
  if (bot !== undefined) return { kind: bot }
  const connector = connectorOf(toolName, connectors)
  if (connector !== undefined) return { kind: "connector", name: connector.name }
  const variant = classifyTool(toolName)
  return variant === "others" ? { kind: "other" } : { kind: variant }
}
