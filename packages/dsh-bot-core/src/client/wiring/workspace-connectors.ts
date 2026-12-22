import { createElement } from "react"
import type { GlobalSettingsSection, GlobalSettingsSectionProps } from "../global-settings/sections"
import { IconFolder } from "../icons"
import { lazyComponent } from "../lazy"
import type { ClientContext } from "../types"
import { workspacesParentOf } from "../workspace-connectors/pages"
import type { WorkspaceConnectorsSectionDeps } from "../workspace-connectors/WorkspaceConnectorsSection"
import type { SettingsScreens } from "./screens"

export const WORKSPACE_CONNECTORS_SECTION = "bot-core.workspaces"

const LazyWorkspaceConnectorsSection = lazyComponent(() =>
  import("../workspace-connectors/WorkspaceConnectorsSection").then(
    (module) => module.WorkspaceConnectorsSection,
  ),
)

export function workspaceConnectorsSection(
  deps: WorkspaceConnectorsSectionDeps,
): GlobalSettingsSection {
  return {
    id: WORKSPACE_CONNECTORS_SECTION,
    order: 220,
    label: (t) => t("global.workspaces"),
    icon: IconFolder,
    component: (props: GlobalSettingsSectionProps) =>
      createElement(LazyWorkspaceConnectorsSection, { ...props, ...deps }),
    parentOf: workspacesParentOf,
  }
}

export function wireWorkspaceConnectors(
  ctx: ClientContext,
  deps: WorkspaceConnectorsSectionDeps,
  screens: Pick<SettingsScreens, "global">,
): void {
  ctx.effect(
    () => screens.global.sections.register(workspaceConnectorsSection(deps)),
    "bot-core: Workspaces section",
  )
}
