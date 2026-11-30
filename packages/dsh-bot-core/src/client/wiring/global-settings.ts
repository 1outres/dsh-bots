import { type SignInHostFace, SignInSlotHost } from "../accounts/sign-in-slot"
import {
  GlobalSettingsScreen,
  type GlobalSettingsScreenFace,
} from "../global-settings/GlobalSettingsScreen"
import type { ClientContext } from "../types"
import { overlay, SIGN_IN_CHILDREN } from "./dialogs"
import type { SettingsScreens } from "./screens"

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
    GlobalSettingsScreen,
  )
  overlay(
    ctx,
    "bot-core.connection-sign-in",
    () => ({ seats: screens.signInSeats }) satisfies SignInHostFace,
    SignInSlotHost,
    SIGN_IN_CHILDREN,
  )
}
