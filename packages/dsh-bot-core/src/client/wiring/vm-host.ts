import { createElement } from "react"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { IconServer } from "../icons"
import { lazyComponent } from "../lazy"
import { derive } from "../observable"
import type { ClientContext } from "../types"
import type { VmHostClient } from "../vm-host/client"
import { vmHostBadge } from "../vm-host/model"
import type { SettingsScreens } from "./screens"

export const VM_HOST_SECTION = "bot-core.vm-host"

const LazyVmHostSection = lazyComponent(() =>
  import("../vm-host/VmHostSection").then((module) => module.VmHostSection),
)

export function wireVmHost(
  ctx: ClientContext,
  host: VmHostClient,
  screens: Pick<SettingsScreens, "global">,
): void {
  const badge = derive([host], vmHostBadge)
  ctx.effect(
    () =>
      screens.global.sections.register({
        id: VM_HOST_SECTION,
        order: 120,
        label: (t) => t("vmHost.title"),
        icon: IconServer,
        component: (props: GlobalSettingsSectionProps) =>
          createElement(LazyVmHostSection, {
            ...props,
            host,
            openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
          }),
        badge: () => badge,
      }),
    "bot-core: VM host section",
  )
}
