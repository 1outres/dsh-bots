import { createElement } from "react"
import type { ExitsClient } from "../exits/client"
import { exitsBadge } from "../exits/model"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { IconServer } from "../icons"
import { lazyComponent } from "../lazy"
import { derive } from "../observable"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const EXITS_SECTION = "bot-core.exits"

const LazyExitsSection = lazyComponent(() =>
  import("../exits/ExitsSection").then((module) => module.ExitsSection),
)

export function wireExits(
  ctx: ClientContext,
  exits: ExitsClient,
  screens: Pick<SettingsScreens, "global">,
): void {
  const badge = derive([exits], exitsBadge)
  ctx.effect(
    () =>
      screens.global.sections.register({
        id: EXITS_SECTION,
        order: 125,
        label: (t) => t("exits.title"),
        icon: IconServer,
        component: (props: GlobalSettingsSectionProps) =>
          createElement(LazyExitsSection, { ...props, exits }),
        badge: () => badge,
      }),
    "bot-core: VPN exits section",
  )
}
