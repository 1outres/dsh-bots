import { type SignInHostFace, SignInSlotHost } from "../accounts/sign-in-slot"
import type { GlobalSettingsScreenFace } from "../global-settings/GlobalSettingsScreen"
import { lazyOn } from "../lazy"
import type { ClientContext } from "../types"
import { overlay, SIGN_IN_CHILDREN } from "./dialogs"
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
        signInSeats: screens.signInSeats,
      }) satisfies GlobalSettingsScreenFace,
    LazyGlobalSettingsScreen,
  )
  overlay(
    ctx,
    "bot-core.connection-sign-in",
    () => ({ seats: screens.signInSeats }) satisfies SignInHostFace,
    SignInSlotHost,
    SIGN_IN_CHILDREN,
  )
}
