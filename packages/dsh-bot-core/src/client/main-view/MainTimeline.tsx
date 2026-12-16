import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import type { BotView } from "../../shared/bots"
import type { ConnectorDecision } from "../../shared/connectors"
import type {
  MainBotQuestion,
  MainMessageAuthor,
  MainPersonMessage,
  MainPresentedFile,
  MainTurnActivity,
  MainTurnOutcome,
} from "../../shared/main-view"
import { Avatar } from "../Avatar"
import type { DecisionOutcome } from "../approvals/actions-model"
import type { UseTurnChat } from "../dsh/chat"
import { MarkdownView } from "../files/MarkdownView"
import { imageMimeType } from "../files/preview"
import { useObservable } from "../hooks"
import type { MessageKey } from "../i18n"
import { IconChevronDown, IconImage } from "../icons"
import { type LocaleFormat, localeFormat } from "../locale-format"
import type { Translate } from "../types"
import { Button, ErrorText, Tag } from "../ui"
import { ActivityLine } from "./ActivityLine"
import { AnswerRow } from "./AnswerRow"
import { ApprovalCard } from "./ApprovalCard"
import { questionsByCall } from "./answers"
import { CodeBlockView } from "./CodeBlockView"
import { MessageActions } from "./CopyAction"
import { type CalendarDays, calendarDays, dayLabel } from "./days"
import { ImageViewer } from "./ImageViewer"
import type { TimelineImages } from "./images"
import { authorName, MessageBubbles, MessageTime, routeOf } from "./message-parts"
import type { TimelineFeed } from "./model"
import { NoticeLine } from "./NoticeLine"
import { PendingMessage } from "./PendingMessage"
import { ProgressRow } from "./ProgressRow"
import type { PresentedImages } from "./presented-images"
import { QuestionCard } from "./QuestionCard"
import {
  type BotBlock,
  type BotEntry,
  botBlocks,
  STREAMING_ID,
  type TimelineRow,
  timelineRows,
} from "./rows"
import type { EarlierState, ReadyTimeline } from "./state"
import { tailEntries } from "./tail"
import type { ConnectorName } from "./tool-kind"
import { UndeliveredLines } from "./UndeliveredLines"
import { UnreadLine } from "./UnreadLine"
import { useDayClock } from "./use-day-clock"
import { useLiveTurn } from "./use-live-turn"
import { useTimelineScroll } from "./use-timeline-scroll"

export interface MainTimelineProps {
  readonly t: Translate
  readonly bot: BotView
  readonly feed: TimelineFeed
  readonly images: TimelineImages
  readonly presentedImages: PresentedImages
  readonly sessionId: string
  readonly useChat: UseTurnChat
  readonly connectors: readonly ConnectorName[]
  decide(actionId: string, decision: ConnectorDecision): Promise<DecisionOutcome>
  reportUnread(count: number): void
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
  const live = useLiveTurn(props.useChat, state.running, props.sessionId, props.connectors)
  const streaming = useMemo(
    () =>
      live?.streaming === undefined || state.running === undefined
        ? undefined
        : {
            kind: "streaming" as const,
            id: STREAMING_ID,
            at: state.running.startedAt,
            text: live.streaming,
          },
    [live?.streaming, state.running],
  )
  const questions = useMemo(() => questionsByCall(state.items), [state.items])
  const entries = useMemo(
    () => tailEntries(state.items, state.pending),
    [state.items, state.pending],
  )
  const now = useDayClock()
  const days = useMemo(() => calendarDays(now, format.dayOf), [now, format])
  const log = useRef<HTMLDivElement>(null)
  const scroll = useTimelineScroll({
    entries,
    earlier: state.earlier,
    loadEarlier: feed.loadEarlier,
  })
  const unreadId = scroll.unreadStart
  const rows = useMemo(
    () => timelineRows(state.items, format.dayOf, streaming, unreadId),
    [state.items, format, streaming, unreadId],
  )
  const { reportUnread } = props
  useEffect(() => {
    reportUnread(scroll.unseen)
  }, [reportUnread, scroll.unseen])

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
            <Row {...props} row={row} format={format} days={days} questions={questions} />
          </Fragment>
        ))}
        {state.running !== undefined && live !== undefined && (
          <ProgressRow
            t={t}
            bot={props.bot}
            running={state.running}
            live={live}
            paused={state.reconnecting}
            useChat={props.useChat}
          />
        )}
        {state.pending.map((message) => (
          <Fragment key={message.id}>
            {unreadId === message.id && <UnreadLine t={t} />}
            <PendingMessage {...props} format={format} message={message} />
          </Fragment>
        ))}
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
  readonly questions: ReadonlyMap<string, MainBotQuestion>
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
    case "notice":
      return <NoticeLine t={t} format={format} item={row.item} />
    case "answer":
      return (
        <AnswerRow
          t={t}
          format={format}
          item={row.item}
          question={props.questions.get(row.item.callId)}
        />
      )
    case "unread":
      return <UnreadLine t={t} />
  }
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
          <MessageBubbles {...props} message={message} />
        </div>
      ))}
    </section>
  )
}

function BotGroup(
  props: RowProps & { readonly at: number; readonly entries: readonly BotEntry[] },
) {
  const { bot, format } = props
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
        {botBlocks(props.entries).map((block) => (
          <BotBlockView key={blockId(block)} {...props} block={block} />
        ))}
      </div>
    </section>
  )
}

const blockId = (block: BotBlock) => (block.kind === "reply" ? block.reply.id : block.entry.id)

function Reply(
  props: RowProps & {
    readonly id: string
    readonly text: string
    readonly activity?: MainTurnActivity
    readonly children?: ReactNode
  },
) {
  const { t, bot, format, activity } = props
  const actions = <MessageActions t={t} text={props.text} side="start" />
  return (
    <div className="dshb-mv-reply" data-dshb-main-view-item={props.id}>
      <div className="dshb-mv-markdown">
        <MarkdownView
          source={props.text}
          breaks
          code={(code) => <CodeBlockView t={t} code={code} />}
        />
      </div>
      {activity === undefined && actions}
      {props.children}
      {activity !== undefined && (
        <ActivityLine
          t={t}
          bot={bot}
          format={format}
          item={activity}
          sessionId={props.sessionId}
          useChat={props.useChat}
          trailing={actions}
        />
      )}
    </div>
  )
}

function BotBlockView(props: RowProps & { readonly block: BotBlock }) {
  const { t, format, block } = props
  if (block.kind === "entry") return <BotEntryView {...props} entry={block.entry} />
  const { reply } = block
  return (
    <Reply {...props} id={reply.id} text={reply.text} {...activityOf(block)}>
      {reply.interrupted && <p className="dshb-mv-note">{t("mainView.interrupted")}</p>}
      <UndeliveredLines t={t} format={format} entries={reply.undelivered} />
    </Reply>
  )
}

const activityOf = (block: Extract<BotBlock, { readonly kind: "reply" }>) =>
  block.activity === undefined ? {} : { activity: block.activity }

function BotEntryView(props: RowProps & { readonly entry: BotEntry }) {
  const { t, bot, format, entry } = props
  switch (entry.kind) {
    case "streaming":
      return <Reply {...props} id={entry.id} text={entry.text} />
    case "presented":
      return (
        <div className="dshb-mv-files" data-dshb-main-view-item={entry.id}>
          {entry.files.map((file) =>
            imageMimeType(file.path) === undefined ? (
              <PresentedChip key={file.path} {...props} file={file} />
            ) : (
              <PresentedImage key={file.path} {...props} sessionId={entry.sessionId} file={file} />
            ),
          )}
        </div>
      )
    case "question":
      return <QuestionCard t={t} bot={bot} item={entry} />
    case "approval":
      return <ApprovalCard t={t} action={entry.action} itemId={entry.id} decide={props.decide} />
    case "activity":
      return (
        <ActivityLine
          t={t}
          bot={bot}
          format={format}
          item={entry}
          sessionId={props.sessionId}
          useChat={props.useChat}
        />
      )
  }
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
