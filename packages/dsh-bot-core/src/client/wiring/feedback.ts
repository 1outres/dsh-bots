import { createElement } from "react"
import type { FeedbackFeed, FeedbackState } from "../feedback/model"
import type {
  GlobalSettingsSection,
  GlobalSettingsSectionProps,
  GlobalSettingsSections,
} from "../global-settings/sections"
import { IconFeedback } from "../icons"
import { lazyComponent } from "../lazy"
import type { Observable } from "../observable"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const FEEDBACK_SECTION = "bot-core.feedback"

const LazyFeedbackSection = lazyComponent(() =>
  import("../feedback/FeedbackSection").then((module) => module.FeedbackSection),
)

export function followFeedbackSection(
  feed: Observable<FeedbackState>,
  sections: Pick<GlobalSettingsSections, "register">,
  section: GlobalSettingsSection,
): () => void {
  let unregister: (() => void) | undefined
  const follow = () => {
    const state = feed.getSnapshot()
    if (state.status !== "ready") return
    if (state.view.enabled && unregister === undefined) unregister = sections.register(section)
    if (!state.view.enabled && unregister !== undefined) {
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

export function wireFeedback(
  ctx: ClientContext,
  feedback: FeedbackFeed,
  screens: Pick<SettingsScreens, "global">,
): void {
  const section: GlobalSettingsSection = {
    id: FEEDBACK_SECTION,
    order: 500,
    label: (t) => t("global.feedback"),
    icon: IconFeedback,
    component: (props: GlobalSettingsSectionProps) =>
      createElement(LazyFeedbackSection, { ...props, feedback }),
  }
  ctx.effect(
    () => followFeedbackSection(feedback, screens.global.sections, section),
    "bot-core: feedback section",
  )
}
