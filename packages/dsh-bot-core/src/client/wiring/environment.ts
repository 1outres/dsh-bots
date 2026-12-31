import { createElement } from "react"
import type { EnvironmentClient } from "../environment/client"
import type { ExitsClient } from "../exits/client"
import { IconServer } from "../icons"
import { lazyComponent } from "../lazy"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const ENVIRONMENT_SECTION = "bot-core.environment"

const LazyEnvironmentSection = lazyComponent(() =>
  import("../environment/EnvironmentSection").then((module) => module.EnvironmentSection),
)

export function wireEnvironment(
  ctx: ClientContext,
  sources: {
    readonly environment: EnvironmentClient
    readonly exits: ExitsClient
    readonly screens: Pick<SettingsScreens, "bot">
  },
): void {
  const { environment, exits, screens } = sources
  ctx.effect(
    () =>
      screens.bot.sections.register({
        id: ENVIRONMENT_SECTION,
        order: 250,
        label: (t) => t("settings.environment"),
        icon: IconServer,
        component: (props) =>
          createElement(LazyEnvironmentSection, { ...props, environment, exits }),
      }),
    "bot-core: VM of a bot",
  )
}
