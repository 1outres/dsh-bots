import { useState } from "react"
import type { MainPendingResult } from "../../shared/main-input"
import type { MainPendingMessage } from "../../shared/main-view"
import { failureKindOf } from "../failure-kind"
import type { LocaleFormat } from "../locale-format"
import { failureKindText, failureText } from "../main-input/failure-text"
import type { Translate } from "../types"
import { Button, Tag } from "../ui"
import { authorName, type MediaProps, MessageBubbles, MessageTime, routeOf } from "./message-parts"

const MODE_KEYS = {
  steer: "mainView.pending.steer",
  queue: "mainView.pending.queue",
} as const

export function PendingMessage(
  props: MediaProps & {
    readonly t: Translate
    readonly format: LocaleFormat
    readonly message: MainPendingMessage
    readonly parked: boolean
    readonly connectionLost: boolean
    readNow(): Promise<MainPendingResult>
    discard(): Promise<MainPendingResult>
  },
) {
  const { t, format, message, parked } = props
  const { author } = message
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const act = async (work: () => Promise<MainPendingResult>) => {
    setBusy(true)
    setError(undefined)
    try {
      const result = await work()
      if (!result.ok) setError(failureText(t, result.failure))
    } catch (error) {
      setError(failureKindText(t, failureKindOf(error, props.connectionLost)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      className="dshb-mv-person"
      data-dshb-main-view-person={author.kind}
      data-dshb-main-view-pending={message.mode}
    >
      <header className="dshb-mv-meta">
        <span className="dshb-mv-name">{authorName(t, author)}</span>
        {author.kind === "channel" && author.owner && <Tag>{t("mainView.owner")}</Tag>}
        <span className="dshb-mv-route">{routeOf(t, author)}</span>
        <MessageTime format={format} at={message.at} />
        <span className="dshb-mv-pending-note">
          {t(parked ? "mainView.pending.parked" : MODE_KEYS[message.mode])}
        </span>
      </header>
      <div className="dshb-mv-message" data-dshb-main-view-item={message.id}>
        <MessageBubbles {...props} message={message} />
      </div>
      {parked && (
        <div className="dshb-mv-pending-actions">
          <Button variant="secondary" disabled={busy} onClick={() => void act(props.readNow)}>
            {t("mainView.pending.readNow")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void act(props.discard)}>
            {t("mainView.pending.discard")}
          </Button>
          {error !== undefined && (
            <span className="dshb-mv-pending-error" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </section>
  )
}
