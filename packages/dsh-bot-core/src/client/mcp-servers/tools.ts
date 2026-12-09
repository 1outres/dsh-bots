import type { ConnectorPermission } from "../../shared/connectors"
import {
  type McpPinnedTool,
  type McpServerView,
  type McpToolDifference,
  type McpToolPermissions,
  mcpToolUsable,
} from "../../shared/mcp-servers"

export type McpToolsStage =
  | { readonly kind: "load" }
  | { readonly kind: "review"; readonly loaded: readonly McpPinnedTool[] }
  | { readonly kind: "active"; readonly tools: readonly McpPinnedTool[] }
  | {
      readonly kind: "accept"
      readonly loaded: readonly McpPinnedTool[]
      readonly differences: readonly McpToolDifference[]
    }

export type McpToolChoices = Readonly<Record<string, ConnectorPermission>>

export type McpToolRow =
  | {
      readonly kind: "usable"
      readonly mcpName: string
      readonly label: string
      readonly original?: string
      readonly permission: ConnectorPermission
    }
  | {
      readonly kind: "unusable"
      readonly mcpName: string
      readonly label: string
      readonly reason: string
    }

export function toolsStageOf(server: McpServerView): McpToolsStage {
  switch (server.state) {
    case "active":
      return { kind: "active", tools: server.tools }
    case "changed":
      return server.loaded === undefined || server.differences === undefined
        ? { kind: "load" }
        : { kind: "accept", loaded: server.loaded, differences: server.differences }
    case "draft":
      return server.loaded === undefined
        ? { kind: "load" }
        : { kind: "review", loaded: server.loaded }
  }
}

export function initialToolChoices(tools: readonly McpPinnedTool[]): McpToolChoices {
  return Object.fromEntries(
    tools.filter(mcpToolUsable).map((tool) => [tool.mcpName, tool.permission]),
  )
}

export const toolChoicesKey = (tools: readonly McpPinnedTool[]): string =>
  tools.map((tool) => `${tool.mcpName}=${tool.permission ?? ""}`).join("\n")

export function chooseTool(
  choices: McpToolChoices,
  mcpName: string,
  permission: ConnectorPermission,
): McpToolChoices {
  return { ...choices, [mcpName]: permission }
}

export function pinPermissionsOf(
  tools: readonly McpPinnedTool[],
  choices: McpToolChoices,
): McpToolPermissions {
  return Object.fromEntries(
    tools.filter(mcpToolUsable).map((tool) => {
      const permission = choices[tool.mcpName]
      if (permission === undefined) throw new Error(`no permission is chosen for "${tool.mcpName}"`)
      return [tool.mcpName, permission]
    }),
  )
}

export function toolRowsOf(
  tools: readonly McpPinnedTool[],
  choices: McpToolChoices,
): readonly McpToolRow[] {
  return tools.map((tool): McpToolRow => {
    if (!mcpToolUsable(tool)) {
      return { kind: "unusable", mcpName: tool.mcpName, label: tool.mcpName, reason: tool.unusable }
    }
    return {
      kind: "usable",
      mcpName: tool.mcpName,
      label: tool.name,
      ...(tool.name === tool.mcpName ? {} : { original: tool.mcpName }),
      permission: choices[tool.mcpName] ?? tool.permission,
    }
  })
}
