import { SLOT } from "../dsh/slots"
import type { DshSettingsPageFace } from "../global-settings/DshSettingsPage"
import { lazyComponent } from "../lazy"
import type { ClientContext } from "../types"
import { NAMESPACE } from "./plugin"

export const DSH_SETTINGS_PAGE = { id: "dsh-bots", order: 70 } as const

const LazyDshSettingsPage = lazyComponent(() =>
  import("../global-settings/DshSettingsPage").then((module) => module.DshSettingsPage),
)

export function wireDshSettings(ctx: ClientContext, face: DshSettingsPageFace): void {
  const t = ctx.locale.bind(NAMESPACE)
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT.settingsSection, () =>
        ctx.slots.register(
          {
            name: SLOT.settingsSection,
            id: DSH_SETTINGS_PAGE.id,
            order: DSH_SETTINGS_PAGE.order,
            label: () => t("dshSettings.nav"),
            locale: NAMESPACE,
            inject: () => face,
          },
          LazyDshSettingsPage,
        ),
      ),
    "bot-core: DSH settings page",
  )
}
