import { useState } from "react"
import type { MainUndelivered } from "../../shared/main-view"
import { IconAlert } from "../icons"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"

export function UndeliveredLines(props: {
  readonly t: Translate
  readonly format: LocaleFormat
  readonly entries: readonly MainUndelivered[]
}) {
  return (
    <>
      {props.entries.map((entry) => (
        <UndeliveredLine key={`${entry.channel}:${entry.at}`} {...props} entry={entry} />
      ))}
    </>
  )
}

function UndeliveredLine(props: {
  readonly t: Translate
  readonly format: LocaleFormat
  readonly entry: MainUndelivered
}) {
  const { t, format, entry } = props
  const [open, setOpen] = useState(false)
  return (
    <div className="dshb-mv-undelivered" data-dshb-main-view-undelivered="">
      <button
        type="button"
        className="dshb-mv-undelivered-head"
        aria-expanded={open}
        title={entry.message}
        onClick={() => setOpen(!open)}
      >
        <IconAlert size={14} />
        <span>{t("mainView.undelivered", { channel: entry.channel })}</span>
      </button>
      {open && (
        <p className="dshb-mv-undelivered-detail">
          {entry.message}
          <span className="dshb-mv-undelivered-time">{format.instant(entry.at, "dateTime")}</span>
        </p>
      )}
    </div>
  )
}
