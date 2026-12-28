import type { ConnectorText } from "@loutres/dsh-connectors/contract"
import { createElement } from "react"
import type { GlobalSettingsSection, GlobalSettingsSectionProps } from "../global-settings/sections"
import { IconRefresh } from "../icons"
import { lazyComponent } from "../lazy"
import type { MigrationClient, MigrationState } from "../migration/client"
import { wireMigrationNotice } from "../migration/notice"
import { migrationReportOf } from "../migration/report"
import type { NoticeStore } from "../notices"
import { derive, type Observable } from "../observable"
import type { ClientContext } from "../types"
import type { SettingsScreens } from "./screens"

export const MIGRATION_SECTION = "bot-core.migration"

const LazyMigrationSection = lazyComponent(() =>
  import("../migration/MigrationSection").then((module) => module.MigrationSection),
)

export function followMigrationSection(
  client: Pick<MigrationClient, "getSnapshot" | "subscribe">,
  sections: Pick<SettingsScreens["global"]["sections"], "register">,
  section: GlobalSettingsSection,
): () => void {
  let unregister: (() => void) | undefined
  const follow = () => {
    const state = client.getSnapshot()
    if (state.status !== "ready") return
    const report = migrationReportOf(state.view)
    if (report !== undefined) {
      if (unregister === undefined) unregister = sections.register(section)
      return
    }
    if (unregister !== undefined) {
      unregister()
      unregister = undefined
    }
  }
  const off = client.subscribe(follow)
  follow()
  return () => {
    off()
    unregister?.()
    unregister = undefined
  }
}

function migrationBadge(client: Observable<MigrationState>) {
  return derive([client], (state) => {
    if (state.status !== "ready") return null
    const report = migrationReportOf(state.view)
    if (report === undefined) return null
    if (report.waitingCount === 0 && report.skippedCount === 0) return null
    return {
      tone: "warning" as const,
      label: (t: GlobalSettingsSectionProps["t"]) => t("migration.badge.attention"),
    }
  })
}

export function wireMigration(
  ctx: ClientContext,
  migration: MigrationClient,
  screens: Pick<SettingsScreens, "global">,
  notices: Pick<NoticeStore, "show">,
): void {
  const badge = migrationBadge(migration)
  const section: GlobalSettingsSection = {
    id: MIGRATION_SECTION,
    order: 130,
    label: (t) => t("migration.title"),
    icon: IconRefresh,
    component: (props: GlobalSettingsSectionProps) =>
      createElement(LazyMigrationSection, {
        ...props,
        migration,
        text: (value: ConnectorText) => ctx.locale.resolveText({ ...value }),
      }),
    badge: () => badge,
  }
  ctx.effect(
    () => followMigrationSection(migration, screens.global.sections, section),
    "bot-core: migration section",
  )
  ctx.effect(() => wireMigrationNotice(migration, notices), "bot-core: migration notice")
}
