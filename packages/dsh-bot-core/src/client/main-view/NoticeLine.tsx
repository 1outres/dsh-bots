import type { ReactNode } from "react"
import type { MainNotice, MainNoticeKind } from "../../shared/main-view"
import type { MessageKey } from "../i18n"
import {
  IconCalendar,
  IconConnectors,
  IconFolder,
  IconGroups,
  IconHeartbeat,
  IconNotes,
  IconSessionLog,
  IconSkills,
  IconSpace,
} from "../icons"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { MessageTime } from "./message-parts"
import { noticeText } from "./notice-text"

const ICON_SIZE = 14

const ICONS: Readonly<Record<MainNoticeKind, ReactNode>> = {
  schedule: <IconCalendar size={ICON_SIZE} />,
  connector: <IconConnectors size={ICON_SIZE} />,
  "connector-event": <IconConnectors size={ICON_SIZE} />,
  heartbeat: <IconHeartbeat size={ICON_SIZE} />,
  session: <IconSessionLog size={ICON_SIZE} />,
  space: <IconSpace size={ICON_SIZE} />,
  peer: <IconGroups size={ICON_SIZE} />,
  file: <IconFolder size={ICON_SIZE} />,
  notes: <IconNotes size={ICON_SIZE} />,
  skills: <IconSkills size={ICON_SIZE} />,
}

const LABELS = {
  schedule: "mainView.notice.schedule",
  connector: "mainView.notice.connector",
  "connector-event": "mainView.notice.connector-event",
  heartbeat: "mainView.notice.heartbeat",
  session: "mainView.notice.session",
  space: "mainView.notice.space",
  peer: "mainView.notice.peer",
  file: "mainView.notice.file",
  notes: "mainView.notice.notes",
  skills: "mainView.notice.skills",
} as const satisfies Record<MainNoticeKind, MessageKey>

export function NoticeLine(props: {
  readonly t: Translate
  readonly format: LocaleFormat
  readonly item: MainNotice
}) {
  const { t, format, item } = props
  const text = item.detail === undefined ? undefined : noticeText(t, format, item.detail)
  return (
    <p className="dshb-mv-notice" data-notice={item.notice} data-dshb-main-view-item={item.id}>
      <span className="dshb-mv-notice-icon" aria-hidden="true">
        {ICONS[item.notice]}
      </span>
      <span className="dshb-mv-notice-text">
        <span className="dshb-mv-notice-kind">{t(LABELS[item.notice])}</span>
        {text !== undefined && (
          <>
            <span className="dshb-mv-flow-sep" aria-hidden="true" />
            <span className="dshb-mv-notice-summary">{text}</span>
          </>
        )}
      </span>
      <MessageTime format={format} at={item.at} />
    </p>
  )
}
