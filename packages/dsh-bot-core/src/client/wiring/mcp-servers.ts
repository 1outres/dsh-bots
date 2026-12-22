import { createElement } from "react"
import type {
  GlobalSettingsSection,
  GlobalSettingsSectionProps,
  GlobalSettingsSections,
} from "../global-settings/sections"
import { IconWrench } from "../icons"
import { lazyComponent } from "../lazy"
import type { McpServersFeed, McpServersState } from "../mcp-servers/feed"
import type { McpServersSectionDeps } from "../mcp-servers/McpServersSection"
import { mcpServersBadge } from "../mcp-servers/view"
import { derive, type Observable } from "../observable"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const MCP_SERVERS_SECTION = "bot-core.mcp-servers"

const LazyMcpServersSection = lazyComponent(() =>
  import("../mcp-servers/McpServersSection").then((module) => module.McpServersSection),
)

export function followMcpServersSection(
  feed: Observable<McpServersState>,
  sections: Pick<GlobalSettingsSections, "register">,
  section: GlobalSettingsSection,
): () => void {
  let unregister: (() => void) | undefined
  const follow = () => {
    const state = feed.getSnapshot()
    if (state.status !== "ready") return
    const available = state.snapshot.available
    if (available && unregister === undefined) unregister = sections.register(section)
    if (!available && unregister !== undefined) {
      unregister()
      unregister = undefined
    }
  }
  const off = feed.subscribe(follow)
  follow()
  return () => {
    off()
    unregister?.()
    unregister = undefined
  }
}

export function mcpServersSection(deps: McpServersSectionDeps): GlobalSettingsSection {
  const badge = derive([deps.mcpServers], mcpServersBadge)
  return {
    id: MCP_SERVERS_SECTION,
    order: 210,
    label: (t) => t("global.mcpServers"),
    icon: IconWrench,
    component: (props: GlobalSettingsSectionProps) =>
      createElement(LazyMcpServersSection, { ...props, ...deps }),
    badge: () => badge,
  }
}

export function wireMcpServers(
  ctx: ClientContext,
  deps: McpServersSectionDeps & { readonly mcpServers: McpServersFeed },
  screens: Pick<SettingsScreens, "global">,
): void {
  const section = mcpServersSection(deps)
  ctx.effect(
    () => followMcpServersSection(deps.mcpServers, screens.global.sections, section),
    "bot-core: MCP servers section",
  )
}
