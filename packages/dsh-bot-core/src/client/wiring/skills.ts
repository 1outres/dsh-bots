import { createElement } from "react"
import { IconSkills } from "../icons"
import { lazyComponent } from "../lazy"
import type { SkillsClient } from "../skills/client"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const SKILLS_SECTION = "bot-core.skills"

const LazySkillsSection = lazyComponent(() =>
  import("../skills/SkillsSection").then((module) => module.SkillsSection),
)

export function wireSkills(
  ctx: ClientContext,
  sources: { readonly skills: SkillsClient; readonly screens: Pick<SettingsScreens, "bot"> },
): void {
  const { skills, screens } = sources
  ctx.effect(
    () =>
      screens.bot.sections.register({
        id: SKILLS_SECTION,
        order: 400,
        label: (t) => t("skills.title"),
        icon: IconSkills,
        component: (props) => createElement(LazySkillsSection, { ...props, skills }),
      }),
    "bot-core: skills of a bot",
  )
}
