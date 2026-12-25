import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useObservable } from "../hooks"
import { IconChevronDown, IconChevronRight } from "../icons"
import type { Translate } from "../types"
import type { ManagedWaitFace } from "./face"
import type { ManagedWaitModel } from "./model"
import {
  currentMainBot,
  type ManagedWait,
  type WaitAnnouncement,
  type WaitPanelState,
  waitAnnouncementOf,
  waitIdentity,
} from "./waits"

export interface ManagedWaitDockProps extends ManagedWaitFace {
  readonly sessionId: string
  readonly t: Translate
}

function WaitRow(props: {
  readonly wait: ManagedWait
  readonly expanded: boolean
  readonly t: Translate
  readonly cardId: string
  readonly seatRef: (element: HTMLDivElement | null) => void
  toggle(): void
  open(): void
}) {
  const { t, wait } = props
  return (
    <li className="dshb-mw-item" data-dshb-managed-wait-row={wait.sessionId}>
      <div className="dshb-mw-row">
        <button
          type="button"
          className="dshb-mw-row-toggle"
          aria-expanded={props.expanded}
          aria-controls={props.expanded ? props.cardId : undefined}
          onClick={props.toggle}
        >
          <span className="dshb-mw-chevron" aria-hidden="true">
            {props.expanded ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
          </span>
          <span className="dshb-mw-name">{wait.name}</span>
          <span className="dshb-mw-waiting">{t("managedWait.waiting")}</span>
        </button>
        <button type="button" className="dshb-mw-open" onClick={props.open}>
          {t("managedWait.open")}
        </button>
      </div>
      {props.expanded && (
        <div
          className="dshb-mw-card"
          id={props.cardId}
          data-dshb-managed-wait={wait.sessionId}
          ref={props.seatRef}
        />
      )}
    </li>
  )
}

function WaitPanelView(props: {
  readonly t: Translate
  readonly state: WaitPanelState
  readonly cardId: string
  readonly announcement: string
  readonly seatRef: (element: HTMLDivElement | null) => void
  toggle(sessionId: string): void
  open(sessionId: string): void
}) {
  return (
    <div className="dshb-mw" data-dshb-managed-waits="">
      {props.state.waits.length > 0 && (
        <section className="dshb-mw-frame" aria-label={props.t("managedWait.region")}>
          <ul className="dshb-mw-rows">
            {props.state.waits.map((wait) => (
              <WaitRow
                key={wait.sessionId}
                wait={wait}
                expanded={props.state.expanded === wait.sessionId}
                t={props.t}
                cardId={props.cardId}
                seatRef={props.seatRef}
                toggle={() => props.toggle(wait.sessionId)}
                open={() => props.open(wait.rootSessionId)}
              />
            ))}
          </ul>
        </section>
      )}
      <div
        className="dshb-mw-live dshb-visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {props.announcement}
      </div>
    </div>
  )
}

function MainWaitPanel(props: ManagedWaitDockProps & { readonly botId: string }) {
  const model: ManagedWaitModel = props.models.of(props.botId)
  const state = useObservable(model)
  const cardId = useId()
  const [announcement, setAnnouncement] = useState<WaitAnnouncement>(() => ({
    seen: new Set(state.waits.map(waitIdentity)),
    text: "",
  }))
  useEffect(() => {
    setAnnouncement((previous) =>
      waitAnnouncementOf(previous, state.waits, (name) =>
        props.t("managedWait.announce", { name }),
      ),
    )
  }, [props.t, state.waits])
  const release = useRef<(() => void) | undefined>(undefined)
  const expanded =
    state.expanded === undefined
      ? undefined
      : state.waits.find((wait) => wait.sessionId === state.expanded)
  const expandedSessionId = expanded?.sessionId
  const seatRef = useCallback(
    (element: HTMLDivElement | null) => {
      release.current?.()
      release.current =
        element === null || expandedSessionId === undefined
          ? undefined
          : props.seats.offer(expandedSessionId, element)
    },
    [expandedSessionId, props.seats],
  )
  return (
    <WaitPanelView
      t={props.t}
      state={state}
      cardId={cardId}
      announcement={state.waits.length === 0 ? "" : announcement.text}
      seatRef={seatRef}
      toggle={(sessionId) => model.click(sessionId)}
      open={props.openSession}
    />
  )
}

export function ManagedWaitDock(props: ManagedWaitDockProps) {
  const bots = useObservable(props.bots)
  const binding = useObservable(props.binding)
  const bot = currentMainBot(binding, bots, props.sessionId)
  if (bot === undefined) return null
  return <MainWaitPanel key={bot.id} {...props} botId={bot.id} />
}
