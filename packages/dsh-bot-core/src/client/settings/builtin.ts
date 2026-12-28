import { createElement } from "react"
import type { ChannelsHub } from "../channels-hub"
import { IconChannels, IconCode, IconConnectors, IconFolder, IconModel, IconUser } from "../icons"
import { lazyComponent } from "../lazy"
import { derive } from "../observable"
import type { ChannelsSectionDeps } from "./ChannelsSection"
import { channelsBadge } from "./channels-badge"
import type { GeneralSectionDeps } from "./GeneralSection"
import type { ModelsSectionDeps } from "./ModelsSection"
import type { SettingsSection, SettingsSectionProps } from "./sections"
import type { ToolsSectionDeps } from "./ToolsSection"
import type { WorkspacesSectionDeps } from "./WorkspacesSection"

const LazyGeneralSection = lazyComponent(() =>
  import("./GeneralSection").then((module) => module.GeneralSection),
)
const LazyModelsSection = lazyComponent(() =>
  import("./ModelsSection").then((module) => module.ModelsSection),
)
const LazyToolsSection = lazyComponent(() =>
  import("./ToolsSection").then((module) => module.ToolsSection),
)
const LazyWorkspacesSection = lazyComponent(() =>
  import("./WorkspacesSection").then((module) => module.WorkspacesSection),
)
const LazyChannelsSection = lazyComponent(() =>
  import("./ChannelsSection").then((module) => module.ChannelsSection),
)
const LazyConnectorsSection = lazyComponent(() =>
  import("./ConnectorsSection").then((module) => module.ConnectorsSection),
)

export const SETTINGS_SECTION = {
  general: "bot-core.general",
  models: "bot-core.models",
  tools: "bot-core.tools",
  workspaces: "bot-core.workspaces",
  channels: "bot-core.channels",
  connectors: "bot-core.connectors",
} as const

export interface BuiltinSectionDeps
  extends GeneralSectionDeps,
    ModelsSectionDeps,
    ToolsSectionDeps,
    Pick<WorkspacesSectionDeps, "workspaces"> {
  readonly channels: ChannelsHub
  openShared(channelId: string): void
  readonly text: ChannelsSectionDeps["text"]
}

export function builtinSettingsSections(deps: BuiltinSectionDeps): SettingsSection[] {
  const general = (props: SettingsSectionProps) =>
    createElement(LazyGeneralSection, {
      ...props,
      saveBot: deps.saveBot,
      deleteBot: deps.deleteBot,
      languages: deps.languages,
      groups: deps.groups,
      openGroups: deps.openGroups,
    })
  const models = (props: SettingsSectionProps) =>
    createElement(LazyModelsSection, {
      ...props,
      models: deps.models,
      readCatalog: deps.readCatalog,
    })
  const toolsSection = (props: SettingsSectionProps) =>
    createElement(LazyToolsSection, { ...props, setToolExecution: deps.setToolExecution })
  const workspaces = (props: SettingsSectionProps) =>
    createElement(LazyWorkspacesSection, {
      ...props,
      workspaces: deps.workspaces,
      readCatalog: deps.readCatalog,
    })
  const channels = (props: SettingsSectionProps) =>
    createElement(LazyChannelsSection, {
      ...props,
      channels: deps.channels,
      text: deps.text,
      openShared: deps.openShared,
    })
  const connectors = (props: SettingsSectionProps) => createElement(LazyConnectorsSection, props)
  return [
    {
      id: SETTINGS_SECTION.general,
      order: 100,
      label: (t) => t("settings.general"),
      icon: IconUser,
      component: general,
    },
    {
      id: SETTINGS_SECTION.models,
      order: 175,
      label: (t) => t("settings.models"),
      icon: IconModel,
      component: models,
    },
    {
      id: SETTINGS_SECTION.tools,
      order: 178,
      label: (t) => t("settings.tools"),
      icon: IconCode,
      component: toolsSection,
    },
    {
      id: SETTINGS_SECTION.workspaces,
      order: 185,
      label: (t) => t("settings.workspaces"),
      icon: IconFolder,
      component: workspaces,
    },
    {
      id: SETTINGS_SECTION.channels,
      order: 200,
      label: (t) => t("settings.channels"),
      icon: IconChannels,
      component: channels,
      badge: (botId) => derive([deps.channels.feed(botId)], channelsBadge),
    },
    {
      id: SETTINGS_SECTION.connectors,
      order: 300,
      label: (t) => t("settings.connectors"),
      icon: IconConnectors,
      component: connectors,
    },
  ]
}
