import type { MainNoticeDetail } from "../../shared/main-view"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"

export function noticeText(
  t: Translate,
  format: LocaleFormat,
  detail: MainNoticeDetail,
): string | undefined {
  switch (detail.kind) {
    case "schedule":
      return t(`mainView.noticeText.schedule.${detail.stage}`, { name: detail.name })
    case "connector":
      return t(`mainView.noticeText.connector.${detail.outcome}`, { title: detail.title })
    case "connector-event":
      return format.count("mainView.noticeText.connectorEvent", detail.count, {
        connectors: detail.connectors.join(t("mainView.noticeText.list")),
      })
    case "heartbeat":
      return heartbeatText(t, format, detail.events, detail.file)
    case "session":
      return sessionText(t, detail.label, detail.stage)
    case "space":
      return format.count("mainView.noticeText.space", detail.count, { title: detail.title })
    case "peer":
      return t(`mainView.noticeText.peer.${detail.stage}`, { name: detail.name })
    case "peer-undelivered":
      return format.count("mainView.noticeText.peerUndelivered", detail.count)
    case "file":
      return format.count("mainView.noticeText.file", detail.count)
    case "notes":
      return t("mainView.noticeText.notes", {
        titles: detail.titles.join(t("mainView.noticeText.list")),
      })
  }
}

function heartbeatText(
  t: Translate,
  format: LocaleFormat,
  events: number,
  file: boolean,
): string | undefined {
  if (events === 0) return file ? t("mainView.noticeText.heartbeat.file") : undefined
  return format.count(
    file ? "mainView.noticeText.heartbeat.eventsAndFile" : "mainView.noticeText.heartbeat.events",
    events,
  )
}

function sessionText(
  t: Translate,
  label: string | undefined,
  stage: Extract<MainNoticeDetail, { readonly kind: "session" }>["stage"],
): string {
  const text = t(`mainView.noticeText.session.${stage}`)
  return label === undefined ? text : t("mainView.noticeText.joined", { label, text })
}
