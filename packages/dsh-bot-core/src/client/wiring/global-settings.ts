import type { GlobalSettingsScreenFace } from "../global-settings/GlobalSettingsScreen"
import { lazyOn } from "../lazy"
import type { ClientContext } from "../types"
import { overlay } from "./dialogs"
import type { SettingsScreens } from "./screens"

const LazyGlobalSettingsScreen = lazyOn(
  () =>
    import("../global-settings/GlobalSettingsScreen").then((module) => module.GlobalSettingsScreen),
  (props) => props.flow.target,
  (target) => target !== null,
)

export function wireGlobalSettings(ctx: ClientContext, screens: SettingsScreens): void {
  const { flow, sections } = screens.global
  overlay(
    ctx,
    "bot-core.global-settings",
    () =>
      ({
        flow,
        sections,
        stack: screens.stack,
      }) satisfies GlobalSettingsScreenFace,
    LazyGlobalSettingsScreen,
  )
}
