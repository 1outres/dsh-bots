import type { MainPendingMessage } from "../../shared/main-view"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { Tag } from "../ui"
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
  },
) {
  const { t, format, message } = props
  const { author } = message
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
        <span className="dshb-mv-pending-note">{t(MODE_KEYS[message.mode])}</span>
      </header>
      <div className="dshb-mv-message" data-dshb-main-view-item={message.id}>
        <MessageBubbles {...props} message={message} />
      </div>
    </section>
  )
}
