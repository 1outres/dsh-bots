import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import type { BotView } from "../../shared/bots"
import type {
  MainBotReply,
  MainMessageAuthor,
  MainPersonMessage,
  MainPresentedFile,
  MainPresentedFiles,
  MainTimelineFile,
  MainTimelineImage,
  MainTurnOutcome,
} from "../../shared/main-view"
import { Avatar } from "../Avatar"
import { MarkdownView } from "../files/MarkdownView"
import { imageMimeType } from "../files/preview"
import { useObservable } from "../hooks"
import type { MessageKey } from "../i18n"
import { IconChevronDown, IconImage } from "../icons"
import { type LocaleFormat, localeFormat } from "../locale-format"
import type { Translate } from "../types"
import { Button, ErrorText, Tag } from "../ui"
import { CodeBlockView } from "./CodeBlockView"
import { MessageActions } from "./CopyAction"
import { type CalendarDays, calendarDays, dayLabel } from "./days"
import { ImageViewer } from "./ImageViewer"
import type { TimelineImages } from "./images"
import { LinkedText } from "./LinkedText"
import type { TimelineFeed } from "./model"
import type { PresentedImages } from "./presented-images"
import { type TimelineRow, timelineRows } from "./rows"
import type { EarlierState, ReadyTimeline } from "./state"
import { useDayClock } from "./use-day-clock"
import { useTimelineScroll } from "./use-timeline-scroll"

export interface MainTimelineProps {
  readonly t: Translate
  readonly bot: BotView
  readonly feed: TimelineFeed
  readonly images: TimelineImages
  readonly presentedImages: PresentedImages
  openFile(path: string): void
}

type StopReason = Extract<MainTurnOutcome["outcome"], { readonly kind: "stopped" }>["by"]

const STOPPED_KEYS = {
  user: "mainView.stoppedTurn",
  system: "mainView.interruptedTurn",
} as const satisfies Record<StopReason, MessageKey>

export function MainTimeline(props: MainTimelineProps) {
  const { t, feed } = props
  const state = useObservable(feed)
  if (state.status === "loading") {
    return (
      <div className="dshb-mv" data-dshb-main-view="" data-state="loading">
        <p className="dshb-mv-status" role="status">
          {t("mainView.loading")}
        </p>
      </div>
    )
  }
  if (state.status === "failed") {
    return (
      <div className="dshb-mv" data-dshb-main-view="" data-state="failed">
        <ErrorText>{t("mainView.failed", { message: state.message })}</ErrorText>
      </div>
    )
  }
  return <TimelineContent {...props} state={state} />
}

function TimelineContent(props: MainTimelineProps & { readonly state: ReadyTimeline }) {
  const { t, state, feed } = props
  const format = useMemo(() => localeFormat(t), [t])
  const rows = useMemo(() => timelineRows(state.items, format.dayOf), [state.items, format])
  const now = useDayClock()
  const days = useMemo(() => calendarDays(now, format.dayOf), [now, format])
  const log = useRef<HTMLDivElement>(null)
  const scroll = useTimelineScroll({
    items: state.items,
    earlier: state.earlier,
    loadEarlier: feed.loadEarlier,
  })

  return (
    <div className="dshb-mv" data-dshb-main-view="" data-state="ready" ref={scroll.root}>
      <div
        className="dshb-mv-column"
        role="log"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: -
        tabIndex={0}
        ref={log}
        aria-label={t("mainView.label", { name: props.bot.name })}
      >
        <EarlierRow t={t} bot={props.bot} earlier={state.earlier} retry={feed.loadEarlier} />
        {rows.map((row) => (
          <Fragment key={row.key}>
            <Row {...props} row={row} format={format} days={days} />
          </Fragment>
        ))}
        {state.running !== undefined && <Typing t={t} bot={props.bot} />}
        {state.reconnecting && (
          <p className="dshb-mv-status" role="status">
            {t("mainView.reconnecting")}
          </p>
        )}
      </div>
      {!scroll.following && (
        <ToBottom
          t={t}
          format={format}
          unseen={scroll.unseen}
          onClick={() => {
            scroll.returnToTail()
            log.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </div>
  )
}

function ToBottom(props: {
  readonly t: Translate
  readonly format: LocaleFormat
  readonly unseen: number
  onClick(): void
}) {
  const { t, format, unseen } = props
  const label = unseen === 0 ? t("mainView.toBottom") : format.count("mainView.toBottomNew", unseen)
  return (
    <div className="dshb-mv-tail">
      <button
        type="button"
        className="dshb-mv-tail-button"
        aria-label={label}
        title={label}
        data-unseen={unseen > 0 ? "" : undefined}
        onClick={props.onClick}
      >
        <IconChevronDown size={18} />
        {unseen > 0 && (
          <span className="dshb-mv-tail-count" aria-hidden="true">
            {format.number(unseen)}
          </span>
        )}
      </button>
    </div>
  )
}

function EarlierRow(props: {
  readonly t: Translate
  readonly bot: BotView
  readonly earlier: EarlierState
  retry(): void
}) {
  const { t, earlier } = props
  switch (earlier.kind) {
    case "none":
      return (
        <div className="dshb-mv-beginning" data-dshb-main-view-beginning="">
          <Avatar avatar={props.bot.avatar} size={48} />
          <h3 className="dshb-mv-beginning-name">{props.bot.name}</h3>
        </div>
      )
    case "more":
    case "loading":
      return (
        <p className="dshb-mv-status" role="status" data-dshb-main-view-earlier="">
          {t("mainView.earlier")}
        </p>
      )
    case "failed":
      return (
        <div className="dshb-mv-earlier-failed">
          <ErrorText>{t("mainView.earlierFailed", { message: earlier.message })}</ErrorText>
          <Button variant="row" onClick={props.retry}>
            {t("mainView.retry")}
          </Button>
        </div>
      )
  }
}

interface RowProps extends MainTimelineProps {
  readonly row: TimelineRow
  readonly format: LocaleFormat
  readonly days: CalendarDays
}

function MessageTime({ format, at }: { readonly format: LocaleFormat; readonly at: number }) {
  return (
    <time
      className="dshb-mv-time"
      dateTime={new Date(at).toISOString()}
      title={format.instant(at, "dateTime")}
    >
      {format.instant(at, "clock")}
    </time>
  )
}

function Row(props: RowProps) {
  const { t, row, format, days } = props
  switch (row.kind) {
    case "day":
      return (
        <div className="dshb-mv-day">
          <span>{dayLabel(t, format, days, row.day)}</span>
        </div>
      )
    case "person":
      return <PersonGroup {...props} author={row.author} at={row.at} messages={row.messages} />
    case "bot":
      return <BotGroup {...props} at={row.at} entries={row.entries} />
    case "turn":
      return <TurnLine t={t} item={row.item} />
  }
}

function authorName(t: Translate, author: MainMessageAuthor): string {
  return author.kind === "web" ? t("mainView.you") : author.name
}

function routeOf(t: Translate, author: MainMessageAuthor): string {
  return author.kind === "web" ? t("mainView.web") : `${author.channel} · ${author.place}`
}

function PersonGroup(
  props: RowProps & {
    readonly author: MainMessageAuthor
    readonly at: number
    readonly messages: readonly MainPersonMessage[]
  },
) {
  const { t, author, format } = props
  return (
    <section className="dshb-mv-person" data-dshb-main-view-person={author.kind}>
      <header className="dshb-mv-meta">
        <span
          className="dshb-mv-name"
          title={author.kind === "channel" ? `@${author.handle}` : undefined}
        >
          {authorName(t, author)}
        </span>
        {author.kind === "channel" && author.owner && <Tag>{t("mainView.owner")}</Tag>}
        {author.kind === "channel" && author.bot && <Tag>{t("mainView.botSender")}</Tag>}
        <span className="dshb-mv-route">{routeOf(t, author)}</span>
        <MessageTime format={format} at={props.at} />
      </header>
      {props.messages.map((message) => (
        <div key={message.id} className="dshb-mv-message" data-dshb-main-view-item={message.id}>
          {message.images.length > 0 && (
            <div className="dshb-mv-images">
              {message.images.map((image) => (
                <Thumbnail
                  key={image.attachmentId}
                  {...props}
                  sessionId={message.sessionId}
                  image={image}
                  single={message.images.length === 1}
                />
              ))}
            </div>
          )}
          {message.files.length > 0 && (
            <div className="dshb-mv-files">
              {message.files.map((file, index) => (
                <FileChip key={`${file.name}:${index}`} {...props} file={file} />
              ))}
            </div>
          )}
          {message.text !== "" && (
            <div className="dshb-mv-bubble">
              <LinkedText text={message.text} />
            </div>
          )}
          <MessageActions t={t} text={message.text} side="end" />
        </div>
      ))}
    </section>
  )
}

function thumbnailSize(image: MainTimelineImage, single: boolean) {
  if (!single) return { width: 96, height: 96 }
  const scale = Math.min(1, 240 / Math.max(image.width, image.height))
  return {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale)),
  }
}

function Thumbnail(
  props: RowProps & {
    readonly sessionId: string
    readonly image: MainTimelineImage
    readonly single: boolean
  },
) {
  const { t, image, images, bot, sessionId } = props
  const [url, setUrl] = useState<string | "failed" | undefined>(undefined)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    images.load(bot.id, sessionId, image.attachmentId).then(
      (loaded) => {
        if (live) setUrl(loaded)
      },
      () => {
        if (live) setUrl("failed")
      },
    )
    return () => {
      live = false
    }
  }, [images, bot.id, sessionId, image.attachmentId])
  const size = thumbnailSize(image, props.single)
  const label = image.name ?? t("mainView.image")
  if (url === undefined || url === "failed") {
    return (
      <span
        className="dshb-mv-thumb"
        data-state={url ?? "loading"}
        style={size}
        title={label}
        role="img"
        aria-label={label}
      >
        <IconImage size={20} />
      </span>
    )
  }
  return (
    <>
      <button
        type="button"
        className="dshb-mv-thumb"
        style={size}
        title={label}
        onClick={() => setOpen(true)}
      >
        <img src={url} alt={label} width={size.width} height={size.height} draggable={false} />
      </button>
      {open && <ImageViewer t={t} src={url} alt={label} onClose={() => setOpen(false)} />}
    </>
  )
}

function FileChip(props: RowProps & { readonly file: MainTimelineFile }) {
  const { file } = props
  const path = file.path
  const body = (
    <>
      <span className="dshb-mv-file-name">{file.name}</span>
      <span className="dshb-mv-file-meta">{file.size}</span>
    </>
  )
  return path === undefined ? (
    <span className="dshb-mv-file" title={file.name}>
      {body}
    </span>
  ) : (
    <button
      type="button"
      className="dshb-mv-file"
      title={path}
      onClick={() => props.openFile(path)}
    >
      {body}
    </button>
  )
}

function BotGroup(
  props: RowProps & {
    readonly at: number
    readonly entries: readonly (MainBotReply | MainPresentedFiles)[]
  },
) {
  const { t, bot, format } = props
  return (
    <section className="dshb-mv-bot" data-dshb-main-view-bot="">
      <span className="dshb-mv-avatar">
        <Avatar avatar={bot.avatar} size={28} />
      </span>
      <div className="dshb-mv-bot-body">
        <header className="dshb-mv-meta">
          <span className="dshb-mv-name">{bot.name}</span>
          <MessageTime format={format} at={props.at} />
        </header>
        {props.entries.map((entry) =>
          entry.kind === "reply" ? (
            <div key={entry.id} className="dshb-mv-reply" data-dshb-main-view-item={entry.id}>
              <div className="dshb-mv-markdown">
                <MarkdownView
                  source={entry.text}
                  code={(code) => <CodeBlockView t={t} code={code} />}
                />
              </div>
              <MessageActions t={t} text={entry.text} side="start" />
              {entry.interrupted && <p className="dshb-mv-note">{t("mainView.interrupted")}</p>}
            </div>
          ) : (
            <div key={entry.id} className="dshb-mv-files" data-dshb-main-view-item={entry.id}>
              {entry.files.map((file) =>
                imageMimeType(file.path) === undefined ? (
                  <PresentedChip key={file.path} {...props} file={file} />
                ) : (
                  <PresentedImage
                    key={file.path}
                    {...props}
                    sessionId={entry.sessionId}
                    file={file}
                  />
                ),
              )}
            </div>
          ),
        )}
      </div>
    </section>
  )
}

function PresentedChip(props: RowProps & { readonly file: MainPresentedFile }) {
  const { file } = props
  return (
    <button
      type="button"
      className="dshb-mv-file"
      data-presented=""
      title={file.path}
      onClick={() => props.openFile(file.path)}
    >
      <span className="dshb-mv-file-name">{file.name}</span>
      {file.description !== undefined && (
        <span className="dshb-mv-file-meta">{file.description}</span>
      )}
    </button>
  )
}

type PresentedImageState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly url: string }

function PresentedImage(
  props: RowProps & { readonly sessionId: string; readonly file: MainPresentedFile },
) {
  const { t, file, presentedImages, sessionId } = props
  const [state, setState] = useState<PresentedImageState>({ kind: "loading" })
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    const show = (loaded: string | undefined) => {
      if (!live) return
      setState(loaded === undefined ? { kind: "failed" } : { kind: "ready", url: loaded })
    }
    presentedImages.load(sessionId, file.path).then(show, () => show(undefined))
    return () => {
      live = false
    }
  }, [presentedImages, sessionId, file.path])
  const label = file.description ?? file.name
  if (state.kind === "loading") {
    return (
      <span
        className="dshb-mv-thumb dshb-mv-presented-image"
        data-state="loading"
        data-dshb-presented-image=""
        title={file.name}
        role="img"
        aria-label={t("mainView.image")}
      >
        <IconImage size={20} />
      </span>
    )
  }
  if (state.kind === "failed") return <PresentedChip {...props} file={file} />
  return (
    <figure className="dshb-mv-picture" data-dshb-presented-image="">
      <button
        type="button"
        className="dshb-mv-picture-button"
        title={label}
        onClick={() => setOpen(true)}
      >
        <img className="dshb-mv-picture-image" src={state.url} alt={label} draggable={false} />
      </button>
      {file.description !== undefined && (
        <figcaption className="dshb-mv-caption">{file.description}</figcaption>
      )}
      {open && <ImageViewer t={t} src={state.url} alt={label} onClose={() => setOpen(false)} />}
    </figure>
  )
}

function TurnLine({ t, item }: { readonly t: Translate; readonly item: MainTurnOutcome }) {
  const { outcome } = item
  return (
    <p
      className="dshb-mv-turn"
      data-outcome={outcome.kind}
      data-by={outcome.kind === "stopped" ? outcome.by : undefined}
    >
      <span className="dshb-mv-turn-dot" aria-hidden="true" />
      {outcome.kind === "failed"
        ? t("mainView.failedTurn", { message: outcome.message })
        : t(STOPPED_KEYS[outcome.by])}
    </p>
  )
}

function Typing({ t, bot }: { readonly t: Translate; readonly bot: BotView }) {
  return (
    <div
      className="dshb-mv-typing"
      role="status"
      aria-label={t("mainView.typing", { name: bot.name })}
    >
      <span className="dshb-mv-avatar">
        <Avatar avatar={bot.avatar} size={28} />
      </span>
      <span className="dshb-mv-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </div>
  )
}
