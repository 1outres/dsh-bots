import { useState } from "react"
import {
  type BotFeedbackView,
  FEEDBACK_STATUSES,
  type FeedbackModel,
  type FeedbackReportView,
  type FeedbackStatus,
} from "../../shared/feedback"
import type { WorkingSessionKind } from "../../shared/sessions"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { useNow, useObservable } from "../hooks"
import { IconFeedback } from "../icons"
import { localeFormat } from "../locale-format"
import type { Translate } from "../types"
import {
  BlockRow,
  ButtonRow,
  CopyButton,
  clipboardWritable,
  EmptyState,
  ErrorText,
  Group,
  NavRow,
  PageTitle,
  Row,
  Segmented,
  Select,
  StatusPill,
  Switch,
  Tag,
  useRefreshingQuery,
} from "../ui"
import { type FeedbackActions, feedbackActions } from "./actions"
import { feedbackMarkdown } from "./markdown"
import type { FeedbackFeed } from "./model"
import {
  botLabel,
  DEFAULT_FEEDBACK_FILTER,
  type FeedbackFilter,
  feedbackDetail,
  filterChoices,
  filterReports,
  reportOfDetail,
  reportQueryKey,
  statusTone,
  timesText,
} from "./view"

export interface FeedbackSectionDeps {
  readonly feedback: FeedbackFeed
}

type SectionProps = GlobalSettingsSectionProps & FeedbackSectionDeps

interface PageFailure {
  readonly detail: string | null
  readonly message: string
}

const sessionText = (t: Translate, kind: WorkingSessionKind) => t(`feedback.session.${kind}`)

const routeText = (model: FeedbackModel) => `${model.provider}/${model.model}`

export function FeedbackSection(props: SectionProps) {
  const { t, feedback, page, confirm } = props
  const state = useObservable(feedback)
  const [filter, setFilter] = useState<FeedbackFilter>(DEFAULT_FEEDBACK_FILTER)
  const [failed, setFailed] = useState<PageFailure | null>(null)
  const now = useNow(true)
  const actions = feedbackActions({
    t,
    feedback,
    confirm,
    back: page.back,
    fail: (message) => setFailed(message === null ? null : { detail: page.detail, message }),
  })
  const failure = failed?.detail === page.detail ? failed.message : null
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("feedback.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return <ErrorText>{t("feedback.unavailable", { message: state.failure.message })}</ErrorText>
  }
  const shown = reportOfDetail(page.detail)
  if (shown !== undefined) {
    return (
      <FeedbackReportPage
        key={shown}
        t={t}
        feedback={feedback}
        reportId={shown}
        view={state.view}
        actions={actions}
        failure={failure}
      />
    )
  }
  return (
    <FeedbackList
      t={t}
      view={state.view}
      filter={filter}
      onFilter={setFilter}
      onOpen={(reportId) => page.open(feedbackDetail(reportId))}
      actions={actions}
      failure={failure}
      now={now}
    />
  )
}

export interface FeedbackListProps {
  readonly t: Translate
  readonly view: BotFeedbackView
  readonly filter: FeedbackFilter
  onFilter(filter: FeedbackFilter): void
  onOpen(reportId: string): void
  readonly actions: Pick<FeedbackActions, "toggle" | "toggleWorkspace">
  readonly failure: string | null
  readonly now: number
}

export function FeedbackList(props: FeedbackListProps) {
  const { t, view, filter, onFilter, actions, now } = props
  const format = localeFormat(t)
  const choices = filterChoices(t, view)
  const reports = filterReports(view.reports, filter)
  return (
    <div className="dshb-feedback" data-dshb-feedback="">
      {view.bots.length > 0 && (
        <Group title={t("feedback.bots")}>
          {view.bots.map((bot) => (
            <Row
              key={bot.botId}
              label={bot.name}
              meta={t("feedback.bot.open", { count: bot.open })}
              marks={{ "data-dshb-feedback-bot": bot.botId }}
              trailing={
                <Switch
                  checked={bot.enabled}
                  label={t("feedback.bot.toggle", { name: bot.name })}
                  onChange={(enabled) => void actions.toggle(bot.botId, enabled)}
                />
              }
            />
          ))}
        </Group>
      )}
      {view.workspaces.length > 0 && (
        <Group title={t("feedback.workspaces")}>
          {view.workspaces.map((workspace) => (
            <Row
              key={workspace.workspaceId}
              label={workspace.title}
              meta={workspace.path}
              marks={{ "data-dshb-feedback-workspace": workspace.workspaceId }}
              trailing={
                <Switch
                  checked={workspace.enabled}
                  label={t("feedback.workspace.toggle", { name: workspace.title })}
                  onChange={(enabled) =>
                    void actions.toggleWorkspace(workspace.workspaceId, enabled)
                  }
                />
              }
            />
          ))}
        </Group>
      )}
      {props.failure !== null && <ErrorText>{props.failure}</ErrorText>}
      <div className="dshb-feedback-filters">
        <Select
          label={t("feedback.filter.bot")}
          value={filter.bot}
          choices={choices.bots}
          onChange={(bot) => onFilter({ ...filter, bot })}
        />
        <Select
          label={t("feedback.filter.status")}
          value={filter.status}
          choices={choices.statuses}
          onChange={(status) => onFilter({ ...filter, status })}
        />
        <Select
          label={t("feedback.filter.kind")}
          value={filter.kind}
          choices={choices.kinds}
          onChange={(kind) => onFilter({ ...filter, kind })}
        />
      </div>
      {reports.length === 0 ? (
        <EmptyState
          icon={<IconFeedback size={28} />}
          title={t(view.reports.length === 0 ? "feedback.empty" : "feedback.noMatch")}
        />
      ) : (
        <Group title={t("feedback.results", { count: reports.length })}>
          {reports.map((report) => (
            <NavRow
              key={report.id}
              label={report.title}
              meta={[
                t(`feedback.kind.${report.kind}`),
                botLabel(t, report.bot),
                timesText(t, report.occurrences),
                format.relative(report.lastAt, now, "elapsed"),
              ].join(" · ")}
              trailing={
                <>
                  <CopyId t={t} reportId={report.id} />
                  <StatusPill
                    tone={statusTone(report.status)}
                    label={t(`feedback.status.${report.status}`)}
                  />
                </>
              }
              onOpen={() => props.onOpen(report.id)}
              marks={{ "data-dshb-feedback-report": report.id }}
            />
          ))}
        </Group>
      )}
    </div>
  )
}

function CopyId({ t, reportId }: { readonly t: Translate; readonly reportId: string }) {
  return (
    <CopyButton
      text={reportId}
      label={t("feedback.copyId")}
      copiedLabel={t("feedback.copiedId")}
      marks={{ "data-dshb-feedback-copy-id": reportId }}
    />
  )
}

function FeedbackReportPage(props: {
  readonly t: Translate
  readonly feedback: FeedbackFeed
  readonly reportId: string
  readonly view: BotFeedbackView
  readonly actions: FeedbackActions
  readonly failure: string | null
}) {
  const { t, feedback, reportId } = props
  const query = useRefreshingQuery(reportQueryKey(props.view, reportId), () =>
    feedback.report(reportId),
  )
  if (query.status === "loading") {
    return (
      <Group>
        <Row label={t("feedback.detail.loading")} />
      </Group>
    )
  }
  if (query.status === "failed") {
    return <ErrorText>{t("feedback.detail.unavailable", { message: query.message })}</ErrorText>
  }
  return (
    <FeedbackReport
      t={t}
      report={query.value}
      actions={props.actions}
      failure={props.failure}
      copyable={clipboardWritable()}
    />
  )
}

function TextBlock({ label, text }: { readonly label: string; readonly text: string }) {
  return (
    <BlockRow label={label}>
      <div className="dshb-feedback-text">{text}</div>
    </BlockRow>
  )
}

export interface FeedbackReportProps {
  readonly t: Translate
  readonly report: FeedbackReportView
  readonly actions: Pick<FeedbackActions, "changeStatus" | "remove">
  readonly failure: string | null
  readonly copyable: boolean
}

export function FeedbackReport(props: FeedbackReportProps) {
  const { t, report, actions } = props
  const format = localeFormat(t)
  const none = t("feedback.detail.none")
  const listOf = (names: readonly string[]) => (names.length === 0 ? none : names.join(", "))
  return (
    <div className="dshb-feedback" data-dshb-feedback-page={report.id}>
      <PageTitle
        tag={<Tag>{t(`feedback.kind.${report.kind}`)}</Tag>}
        trailing={
          <StatusPill
            tone={statusTone(report.status)}
            label={t(`feedback.status.${report.status}`)}
          />
        }
      >
        {report.title}
      </PageTitle>
      <Group>
        <Row
          label={t("feedback.detail.id")}
          meta={report.id}
          marks={{ "data-dshb-feedback-id": report.id }}
          trailing={props.copyable ? <CopyId t={t} reportId={report.id} /> : undefined}
        />
        <Row label={t("feedback.detail.bot")} meta={botLabel(t, report.bot)} />
        <Row
          label={t("feedback.detail.session")}
          meta={sessionText(t, report.origin.sessionKind)}
        />
        <Row label={t("feedback.detail.version")} meta={report.origin.version} />
        <Row label={t("feedback.detail.dshVersion")} meta={report.origin.dshVersion} />
        <Row
          label={t("feedback.detail.model")}
          meta={routeText(report.origin.model)}
          marks={{ "data-dshb-feedback-model": "" }}
        />
        <Row
          label={t("feedback.detail.first")}
          meta={format.instant(report.createdAt, "dateTime")}
        />
        <Row label={t("feedback.detail.last")} meta={format.instant(report.lastAt, "dateTime")} />
        <Row label={t("feedback.detail.times")} meta={timesText(t, report.occurrences)} />
        <Row label={t("feedback.detail.tools")} meta={listOf(report.tools)} />
        <Row label={t("feedback.detail.connectors")} meta={listOf(report.connectors)} />
      </Group>
      <Group>
        <TextBlock label={t("feedback.detail.tried")} text={report.tried} />
        <TextBlock label={t("feedback.detail.happened")} text={report.happened} />
        {report.workaround !== undefined && (
          <TextBlock label={t("feedback.detail.workaround")} text={report.workaround} />
        )}
        <TextBlock label={t("feedback.detail.wanted")} text={report.wanted} />
      </Group>
      {report.recent.length > 0 && (
        <Group title={t("feedback.detail.recent")}>
          {report.recent.map((entry) => (
            <BlockRow
              key={`${entry.at}:${entry.sessionId}`}
              label={format.instant(entry.at, "dateTime")}
              meta={[
                sessionText(t, entry.sessionKind),
                `dsh-bots ${entry.version}`,
                `DSH ${entry.dshVersion}`,
                routeText(entry.model),
              ].join(" · ")}
              marks={{ "data-dshb-feedback-occurrence": String(entry.at) }}
            >
              <div className="dshb-feedback-text">{entry.happened}</div>
              {entry.workaround !== undefined && (
                <div className="dshb-feedback-text" data-dshb-feedback-workaround="">
                  {t("feedback.detail.workaroundOf", { text: entry.workaround })}
                </div>
              )}
            </BlockRow>
          ))}
        </Group>
      )}
      <Group>
        <Row
          label={t("feedback.detail.status")}
          trailing={
            <Segmented
              label={t("feedback.detail.status")}
              value={report.status}
              choices={FEEDBACK_STATUSES.map((status: FeedbackStatus) => ({
                value: status,
                label: t(`feedback.status.${status}`),
              }))}
              onChange={(status) => void actions.changeStatus(report.id, status)}
            />
          }
        />
        {props.copyable && (
          <Row
            label={t("feedback.detail.markdown")}
            trailing={
              <CopyButton
                text={feedbackMarkdown(report)}
                label={t("feedback.detail.copy")}
                copiedLabel={t("feedback.detail.copied")}
                marks={{ "data-dshb-feedback-copy": "" }}
              />
            }
          />
        )}
        <ButtonRow
          label={t("feedback.delete")}
          tone="danger"
          onClick={() => void actions.remove(report.id)}
          marks={{ "data-dshb-feedback-delete": "" }}
        />
      </Group>
      {props.failure !== null && <ErrorText>{props.failure}</ErrorText>}
    </div>
  )
}
