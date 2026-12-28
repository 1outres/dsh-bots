import type { ConnectorText } from "@loutres/dsh-connectors/contract"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { useObservable } from "../hooks"
import type { Observable } from "../observable"
import { Group } from "../ui/Group"
import { BlockRow, Row } from "../ui/Row"
import type { MigrationClient, MigrationState } from "./client"
import { type MigrationReport, migrationReportOf } from "./report"

export interface MigrationSectionProps extends GlobalSettingsSectionProps {
  readonly migration: Pick<MigrationClient, "getSnapshot" | "subscribe">
  readonly text: (text: ConnectorText) => string
}

export function MigrationSection(props: MigrationSectionProps) {
  const state = useObservable(props.migration as Observable<MigrationState>)
  if (state.status !== "ready") return null
  const report = migrationReportOf(state.view)
  if (report === undefined) return null
  return <MigrationBody {...props} report={report} />
}

function countText(
  t: GlobalSettingsSectionProps["t"],
  count: MigrationReport["counts"][number],
): string {
  return t("migration.counts.value", {
    done: count.done,
    skipped: count.skipped,
    waiting: count.waiting,
    pending: count.pending,
  })
}

function reasonText(
  step: MigrationReport["waiting"][number],
  t: GlobalSettingsSectionProps["t"],
  text: (value: ConnectorText) => string,
): string {
  return step.reason === undefined ? t("migration.reason.unknown") : text(step.reason)
}

function MigrationBody(props: MigrationSectionProps & { readonly report: MigrationReport }) {
  const { t, text, report } = props
  return (
    <div className="dshb-migration" data-dshb-migration="">
      {report.counts.length > 0 && (
        <Group title={t("migration.counts")}>
          {report.counts.map((count) => (
            <Row
              key={count.kind}
              label={t(`migration.kind.${count.kind}`)}
              meta={countText(t, count)}
              marks={{ "data-dshb-migration-count": count.kind }}
            />
          ))}
        </Group>
      )}
      {report.waiting.length > 0 && (
        <Group title={t("migration.waiting")}>
          {report.waiting.map((step) => (
            <BlockRow
              key={step.key}
              label={t(`migration.kind.${step.kind}`)}
              meta={step.key}
              marks={{ "data-dshb-migration-waiting": step.key }}
            >
              <div className="dshb-migration-text">{reasonText(step, t, text)}</div>
            </BlockRow>
          ))}
        </Group>
      )}
      {report.skipped.length > 0 && (
        <Group title={t("migration.skipped")}>
          {report.skipped.map((step) => (
            <BlockRow
              key={step.key}
              label={t(`migration.kind.${step.kind}`)}
              meta={step.key}
              marks={{ "data-dshb-migration-skipped": step.key }}
            >
              <div className="dshb-migration-text">{reasonText(step, t, text)}</div>
            </BlockRow>
          ))}
        </Group>
      )}
      {(report.removals > 0 || report.heldMails > 0) && (
        <Group title={t("migration.notMoved")}>
          {report.removals > 0 && (
            <Row
              label={t("migration.removals")}
              meta={t("migration.count", { count: report.removals })}
              marks={{ "data-dshb-migration-removals": String(report.removals) }}
            />
          )}
          {report.heldMails > 0 && (
            <Row
              label={t("migration.heldMails")}
              meta={t("migration.count", { count: report.heldMails })}
              marks={{ "data-dshb-migration-held": String(report.heldMails) }}
            />
          )}
        </Group>
      )}
      {report.googleRedirectUri !== undefined && (
        <Group title={t("migration.oauth.title")}>
          <Row
            label={t("migration.oauth.label")}
            meta={report.googleRedirectUri}
            marks={{ "data-dshb-migration-redirect": report.googleRedirectUri }}
          />
          <p className="dshb-migration-text">{t("migration.oauth.hint")}</p>
        </Group>
      )}
    </div>
  )
}
