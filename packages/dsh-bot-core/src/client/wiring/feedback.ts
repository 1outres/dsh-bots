import { createElement } from "react"
import { FeedbackSection } from "../feedback/FeedbackSection"
import type { FeedbackFeed } from "../feedback/model"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { IconFeedback } from "../icons"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const FEEDBACK_SECTION = "bot-core.feedback"

export function wireFeedback(
  ctx: ClientContext,
  feedback: FeedbackFeed,
  screens: Pick<SettingsScreens, "global">,
): void {
  ctx.effect(
    () =>
      screens.global.sections.register({
        id: FEEDBACK_SECTION,
        order: 500,
        label: (t) => t("global.feedback"),
        icon: IconFeedback,
        component: (props: GlobalSettingsSectionProps) =>
          createElement(FeedbackSection, { ...props, feedback }),
      }),
    "bot-core: feedback section",
  )
}
