import {
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react"
import { formatBytes } from "../../shared/bytes"
import { useObservable } from "../hooks"
import { IconClose, IconPlus, Spinner } from "../icons"
import type { Translate } from "../types"
import { type DraftAttachment, isImage } from "./draft"
import { problemText } from "./failure-text"
import { keyIntent } from "./keys"
import type { MainComposerModel } from "./model"
import { actionsOf, availabilityOf, type ComposerState, sendDisabled } from "./state"
import { composerTextMaxHeight } from "./viewport"

export interface MainComposerFace {
  composerOf(sessionId: string | undefined): MainComposerModel | undefined
}

export interface MainComposerProps extends MainComposerFace {
  readonly t: Translate
  readonly sessionId?: string
  readonly variant: "hero" | "composer"
  readonly disabled?: boolean
  readonly blocked?: { readonly reason: string }
  readonly placeholder?: string
}

export function MainComposer(props: MainComposerProps) {
  const model = props.composerOf(props.sessionId)
  if (model === undefined) return null
  return <ComposerCard {...props} model={model} />
}

function placeholderOf(props: MainComposerProps): string {
  if (props.blocked !== undefined) return props.blocked.reason
  if (props.placeholder !== undefined) return props.placeholder
  return props.t("mainComposer.placeholder")
}

function filesOf(list: FileList | null | undefined): File[] {
  return list === null || list === undefined ? [] : [...list]
}

function coarsePointer(): boolean {
  return window.matchMedia("(pointer: coarse)").matches
}

function useComposerMaxHeight(): number | undefined {
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined)
  useEffect(() => {
    const viewport = window.visualViewport
    const update = () => setMaxHeight(composerTextMaxHeight(viewport?.height ?? window.innerHeight))
    update()
    viewport?.addEventListener("resize", update)
    viewport?.addEventListener("scroll", update)
    window.addEventListener("resize", update)
    return () => {
      viewport?.removeEventListener("resize", update)
      viewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [])
  return maxHeight
}

function ComposerCard(props: MainComposerProps & { readonly model: MainComposerModel }) {
  const { t, model } = props
  const composer = useObservable(model)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const maxHeight = useComposerMaxHeight()
  const locked = props.disabled === true || props.blocked !== undefined
  const editable = !locked && !composer.sending
  const { primary } = actionsOf(composer, locked)
  const failed = composer.draft.attachments.filter(
    (attachment) => attachment.status.kind === "failed",
  )
  const placeholder = placeholderOf(props)
  const { text } = composer.draft

  useEffect(() => {
    if (!editable || coarsePointer()) return
    textRef.current?.focus({ preventScroll: true })
  }, [editable, model])

  const add = (files: readonly File[]) => {
    if (!editable || files.length === 0) return
    model.addFiles(files)
  }
  const submit = () => {
    if (primary.kind === "send") void model.send()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const intent = keyIntent({
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      isComposing: event.nativeEvent.isComposing,
      keyCode: event.keyCode,
      coarsePointer: coarsePointer(),
    })
    if (intent !== "submit") return
    event.preventDefault()
    submit()
  }
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = filesOf(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    add(files)
  }
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!editable || !event.dataTransfer.types.includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
    setDragging(true)
  }
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false)
    if (!editable) return
    event.preventDefault()
    add(filesOf(event.dataTransfer.files))
  }
  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = filesOf(event.target.files)
    event.target.value = ""
    add(picked)
  }

  return (
    <div
      className="dshb-mc"
      data-dshb-main-composer=""
      data-variant={props.variant}
      data-locked={locked ? "" : undefined}
    >
      {composer.notice !== undefined && (
        <div className="dshb-mc-notice" role="alert">
          <span>{composer.notice}</span>
          <button
            type="button"
            className="dshb-mc-icon"
            aria-label={t("mainComposer.dismiss")}
            onClick={() => model.dismissNotice()}
          >
            <IconClose size={12} />
          </button>
        </div>
      )}
      {composer.sendCheck !== undefined && (
        <p className="dshb-mc-status" role="status">
          {t(
            composer.sendCheck.kind === "confirming"
              ? "mainComposer.checkingSend"
              : "mainComposer.unconfirmedSend",
          )}
        </p>
      )}
      {composer.stopCheck === "confirming" && (
        <p className="dshb-mc-status" role="status">
          {t("mainComposer.checkingStop")}
        </p>
      )}
      <section
        className="dshb-mc-card"
        aria-label={t("mainComposer.label")}
        data-dragging={dragging ? "" : undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragging && (
          <div className="dshb-mc-drop" aria-hidden="true">
            {t("mainComposer.drop")}
          </div>
        )}
        {composer.draft.attachments.length > 0 && (
          <ul className="dshb-mc-attachments" aria-label={t("mainComposer.attachments")}>
            {composer.draft.attachments.map((attachment) => (
              <AttachmentChip
                key={attachment.key}
                t={t}
                attachment={attachment}
                removable={!composer.sending}
                remove={() => model.removeAttachment(attachment.key)}
              />
            ))}
          </ul>
        )}
        {failed.length > 0 && (
          <ul className="dshb-mc-failures" aria-label={t("mainComposer.failures")}>
            {failed.map((attachment) => (
              <AttachmentFailure
                key={attachment.key}
                t={t}
                attachment={attachment}
                retry={() => model.retryAttachment(attachment.key)}
              />
            ))}
          </ul>
        )}
        <div
          className="dshb-mc-scroll"
          style={
            maxHeight === undefined
              ? undefined
              : ({ "--dshb-mc-max-height": `${maxHeight}px` } as CSSProperties)
          }
        >
          <textarea
            ref={textRef}
            className="dshb-mc-input"
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            disabled={locked}
            readOnly={composer.sending}
            onChange={(event) => model.setText(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
        </div>
        <div className="dshb-mc-row">
          <button
            type="button"
            className="dshb-mc-add"
            aria-label={t("mainComposer.attach")}
            title={t("mainComposer.attach")}
            disabled={!editable}
            onClick={() => fileRef.current?.click()}
          >
            <IconPlus size={14} />
          </button>
          <input ref={fileRef} type="file" multiple hidden disabled={!editable} onChange={onPick} />
          <ComposerActionButtons
            t={t}
            composer={composer}
            locked={locked}
            model={model}
            submit={submit}
          />
        </div>
      </section>
    </div>
  )
}

const STOP_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
  </svg>
)

function ComposerActionButtons(props: {
  readonly t: Translate
  readonly composer: ComposerState
  readonly locked: boolean
  readonly model: MainComposerModel
  submit(): void
}) {
  const { t, model } = props
  const { primary, stop } = actionsOf(props.composer, props.locked)
  const availability = availabilityOf(props.composer)
  const sendLabel =
    primary.kind !== "send"
      ? t("mainComposer.send")
      : primary.readiness === "connecting"
        ? t("mainComposer.waitingConnection")
        : availability.kind === "unavailable"
          ? t(`mainComposer.unavailable.${availability.reason}`)
          : t("mainComposer.send")
  return (
    <div className="dshb-mc-actions">
      {primary.kind === "send" && primary.readiness === "connecting" && (
        <span className="dshb-mc-waiting">{t("mainComposer.waitingConnection")}</span>
      )}
      {stop !== undefined && (
        <button
          type="button"
          className="dshb-mc-stop"
          aria-label={t("mainComposer.stop")}
          title={t("mainComposer.stop")}
          data-action="stop"
          disabled={!stop.enabled}
          onClick={() => model.stop()}
        >
          {STOP_ICON}
        </button>
      )}
      {primary.kind === "sending" && (
        <button
          type="button"
          className="dshb-mc-primary"
          aria-label={t("mainComposer.sending")}
          aria-busy="true"
          data-sending=""
          disabled
        >
          <Spinner size={16} />
        </button>
      )}
      {primary.kind === "stop" && (
        <button
          type="button"
          className="dshb-mc-primary"
          aria-label={t("mainComposer.stop")}
          title={t("mainComposer.stop")}
          data-action="stop"
          disabled={!primary.enabled}
          onClick={() => model.stop()}
        >
          {STOP_ICON}
        </button>
      )}
      {primary.kind === "send" && (
        <button
          type="button"
          className="dshb-mc-primary"
          aria-label={sendLabel}
          title={sendLabel}
          data-action="send"
          data-readiness={primary.readiness}
          disabled={sendDisabled(primary.readiness)}
          onClick={props.submit}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M8 1.5 14 7.5 12.6 8.9 9 5.3V15H7V5.3L3.4 8.9 2 7.5Z" fill="currentColor" />
          </svg>
        </button>
      )}
    </div>
  )
}

function AttachmentChip(props: {
  readonly t: Translate
  readonly attachment: DraftAttachment
  readonly removable: boolean
  remove(): void
}) {
  const { t, attachment } = props
  const { status } = attachment
  const picture = isImage(attachment) && attachment.preview !== undefined
  const percent =
    status.kind === "uploading" && attachment.bytes > 0
      ? Math.floor((status.sent / attachment.bytes) * 100)
      : undefined
  const state =
    status.kind === "uploading" ? (
      <span className="dshb-mc-chip-state" role="status">
        {percent === undefined ? <Spinner size={12} /> : `${percent}%`}
      </span>
    ) : status.kind === "failed" ? (
      <span className="dshb-mc-chip-state" data-tone="error">
        {t("mainComposer.uploadFailed")}
      </span>
    ) : null
  return (
    <li
      className="dshb-mc-chip"
      data-status={status.kind}
      data-kind={picture ? "image" : "file"}
      title={attachment.name}
    >
      {picture ? (
        <>
          <img className="dshb-mc-thumb" src={attachment.preview} alt={attachment.name} />
          {state}
        </>
      ) : (
        <span className="dshb-mc-chip-text">
          <span className="dshb-mc-chip-name">{attachment.name}</span>
          <span className="dshb-mc-chip-meta">{state ?? formatBytes(attachment.bytes)}</span>
        </span>
      )}
      {props.removable && (
        <button
          type="button"
          className="dshb-mc-chip-remove"
          aria-label={t("mainComposer.remove", { name: attachment.name })}
          onClick={props.remove}
        >
          <IconClose size={10} />
        </button>
      )}
    </li>
  )
}

function AttachmentFailure(props: {
  readonly t: Translate
  readonly attachment: DraftAttachment
  retry(): void
}) {
  const { t, attachment } = props
  const { status } = attachment
  if (status.kind !== "failed") return null
  return (
    <li className="dshb-mc-failure">
      <span className="dshb-mc-failure-text">{problemText(t, status.problem)}</span>
      {status.retryable && (
        <button
          type="button"
          className="dshb-mc-retry"
          aria-label={t("mainComposer.retryFile", { name: attachment.name })}
          onClick={props.retry}
        >
          {t("mainComposer.retry")}
        </button>
      )}
    </li>
  )
}
