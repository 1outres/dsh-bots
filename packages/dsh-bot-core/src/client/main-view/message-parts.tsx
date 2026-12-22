import { useEffect, useRef, useState } from "react"
import type { BotView } from "../../shared/bots"
import type { MainMessageAuthor, MainTimelineFile, MainTimelineImage } from "../../shared/main-view"
import { IconImage } from "../icons"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { MessageActions } from "./CopyAction"
import { ImageViewer } from "./ImageViewer"
import type { TimelineImages } from "./images"
import { LinkedText } from "./LinkedText"
import { useInView } from "./use-in-view"

export interface MediaProps {
  readonly t: Translate
  readonly bot: BotView
  readonly images: TimelineImages
  openFile(path: string): void
  readonly retryKey: number
}

export interface MessageContent {
  readonly sessionId: string
  readonly text: string
  readonly images: readonly MainTimelineImage[]
  readonly files: readonly MainTimelineFile[]
}

export function MessageTime({
  format,
  at,
}: {
  readonly format: LocaleFormat
  readonly at: number
}) {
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

export function authorName(t: Translate, author: MainMessageAuthor): string {
  return author.kind === "web" ? t("mainView.you") : author.name
}

export function routeOf(t: Translate, author: MainMessageAuthor): string {
  return author.kind === "web" ? t("mainView.web") : `${author.channel} · ${author.place}`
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
  props: MediaProps & {
    readonly sessionId: string
    readonly image: MainTimelineImage
    readonly single: boolean
  },
) {
  const { t, image, images, bot, sessionId, retryKey } = props
  const [state, setState] = useState<
    | { readonly kind: "idle" }
    | { readonly kind: "loading" }
    | { readonly kind: "failed" }
    | { readonly kind: "ready"; readonly url: string }
  >({ kind: "idle" })
  const [attempt, setAttempt] = useState(0)
  const loaded = useRef(false)
  const [host, visible] = useInView<HTMLSpanElement>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!visible || loaded.current) return
    let live = true
    setState({ kind: "loading" })
    images.load(bot.id, sessionId, image.attachmentId).then(
      (url) => {
        if (!live) return
        loaded.current = true
        setState({ kind: "ready", url })
      },
      () => {
        if (live) setState({ kind: "failed" })
      },
    )
    return () => {
      live = false
    }
  }, [images, bot.id, sessionId, image.attachmentId, visible, retryKey, attempt])
  const size = thumbnailSize(image, props.single)
  const label = image.name ?? t("mainView.image")
  if (state.kind === "ready") {
    return (
      <span className="dshb-mv-thumb-host" ref={host} style={size}>
        <button type="button" className="dshb-mv-thumb" title={label} onClick={() => setOpen(true)}>
          <img
            src={state.url}
            alt={label}
            width={size.width}
            height={size.height}
            draggable={false}
          />
        </button>
        {open && <ImageViewer t={t} src={state.url} alt={label} onClose={() => setOpen(false)} />}
      </span>
    )
  }
  if (state.kind === "failed") {
    return (
      <span className="dshb-mv-thumb-host" ref={host} style={size}>
        <button
          type="button"
          className="dshb-mv-thumb"
          data-state="failed"
          title={t("mainView.imageRetry")}
          aria-label={t("mainView.imageRetry")}
          onClick={() => {
            loaded.current = false
            setAttempt((value) => value + 1)
          }}
        >
          <IconImage size={20} />
        </button>
      </span>
    )
  }
  return (
    <span className="dshb-mv-thumb-host" ref={host} style={size}>
      <span
        className="dshb-mv-thumb"
        data-state={state.kind}
        style={size}
        title={label}
        role="img"
        aria-label={label}
        aria-busy={state.kind === "loading" || undefined}
      >
        <IconImage size={20} />
      </span>
    </span>
  )
}

function FileChip(props: MediaProps & { readonly file: MainTimelineFile }) {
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

export function MessageBubbles(props: MediaProps & { readonly message: MessageContent }) {
  const { t, message } = props
  return (
    <>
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
    </>
  )
}
