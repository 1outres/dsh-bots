import { useEffect, useState } from "react"
import type { BotView } from "../../shared/bots"
import type { MainMessageAuthor, MainTimelineFile, MainTimelineImage } from "../../shared/main-view"
import { IconImage } from "../icons"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { MessageActions } from "./CopyAction"
import { ImageViewer } from "./ImageViewer"
import type { TimelineImages } from "./images"
import { LinkedText } from "./LinkedText"

export interface MediaProps {
  readonly t: Translate
  readonly bot: BotView
  readonly images: TimelineImages
  openFile(path: string): void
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
