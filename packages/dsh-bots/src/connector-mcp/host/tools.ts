import type { ConnectorPermission, McpPinnedTool, McpToolDifference } from "@loutres/dsh-bot-core"
import { mcpToolUsable, sameMcpValue } from "@loutres/dsh-bot-core"
import { type McpTool, toolSchema } from "@loutres/dsh-bot-core/mcp"

export const MAX_CONNECTOR_TOOL_NAME = 64

const BOT_CORE_TOOLS = ["accounts", "events_list", "events_ack"] as const

export function toolNameOf(mcpName: string): string {
  const plain = mcpName.toLowerCase().replaceAll(/[^a-z0-9_]/g, "_")
  return /^[a-z]/.test(plain) ? plain : `t_${plain}`
}

export const connectorToolName = (serverId: string, name: string): string => `${serverId}_${name}`

export function displayDescription(tool: McpTool, name: string): string {
  return name === tool.name ? tool.description : `${tool.description} (MCP tool "${tool.name}")`
}

export function permissionOf(tool: McpTool, previous: ConnectorPermission | undefined) {
  if (previous !== undefined) return previous
  return tool.annotations?.readOnlyHint === true ? "allow" : "ask"
}

function conversionProblem(tool: McpTool): string | undefined {
  try {
    toolSchema(tool.inputSchema, tool.name)
    return undefined
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return `The arguments of this tool cannot be converted: ${detail}`
  }
}

function unusableOf(
  serverId: string,
  tool: McpTool,
  name: string,
  duplicated: ReadonlySet<string>,
): string | undefined {
  const full = connectorToolName(serverId, name)
  if (duplicated.has(name))
    return `More than one MCP tool becomes "${full}", so none of them is used`
  if (full.length > MAX_CONNECTOR_TOOL_NAME) {
    return `"${full}" is longer than ${MAX_CONNECTOR_TOOL_NAME} characters`
  }
  if ((BOT_CORE_TOOLS as readonly string[]).includes(name)) {
    return `"${full}" is a tool name bot-core adds itself`
  }
  return conversionProblem(tool)
}

export function planTools(
  serverId: string,
  tools: readonly McpTool[],
  previous: readonly McpPinnedTool[],
): readonly McpPinnedTool[] {
  const names = tools.map((tool) => toolNameOf(tool.name))
  const seen = new Set<string>()
  const duplicated = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) duplicated.add(name)
    seen.add(name)
  }
  const before = new Map(previous.map((tool) => [tool.mcpName, tool]))
  return tools.map((tool, index) => {
    const name = names[index] ?? toolNameOf(tool.name)
    const unusable = unusableOf(serverId, tool, name, duplicated)
    const base = {
      mcpName: tool.name,
      description: displayDescription(tool, name),
      inputSchema: tool.inputSchema,
      ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
    }
    return unusable === undefined
      ? { ...base, name, permission: permissionOf(tool, before.get(tool.name)?.permission) }
      : { ...base, unusable }
  })
}

const comparable = (tool: McpPinnedTool) => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
  annotations: tool.annotations,
  unusable: tool.unusable,
})

export function toolDifferences(
  before: readonly McpPinnedTool[],
  after: readonly McpPinnedTool[],
): readonly McpToolDifference[] {
  const old = new Map(before.map((tool) => [tool.mcpName, tool]))
  const next = new Map(after.map((tool) => [tool.mcpName, tool]))
  const names = [...new Set([...old.keys(), ...next.keys()])].sort()
  return names.flatMap((mcpName): readonly McpToolDifference[] => {
    const was = old.get(mcpName)
    const is = next.get(mcpName)
    if (was === undefined) return [{ kind: "added", mcpName }]
    if (is === undefined) return [{ kind: "removed", mcpName }]
    return sameMcpValue(comparable(was), comparable(is)) ? [] : [{ kind: "changed", mcpName }]
  })
}

export function toolsMatch(
  serverId: string,
  pinned: readonly McpPinnedTool[],
  tools: readonly McpTool[],
): boolean {
  const planned = planTools(serverId, tools, pinned)
  return toolDifferences(pinned.filter(mcpToolUsable), planned.filter(mcpToolUsable)).length === 0
}
