import type { ConnectorPanelFrame } from "@loutres/dsh-bot-core"
import type { CSSProperties } from "react"
import type { DeviceKey } from "../contract"
import type { NamedElement } from "../screen/contract"
import { type Abilities, abilitiesOf } from "./abilities"
import type { Gesture } from "./gesture"
import { Outline } from "./Outline"
import { Picture } from "./Picture"
import { knownProblem } from "./problems"
import { type ScreenNotice, screenNotice } from "./screen-notice"
import type { ScreenState } from "./screen-session"
import { SCREEN_CSS } from "./styles"
import { TextEntry } from "./TextEntry"
import type { Translate } from "./translate"

export type { Translate } from "./translate"

export interface ScreenActions {
  onReconnect(): void
  onTake(): void
  onRelease(): void
  onDecline(): void
  onStart(): void
  onGesture(gesture: Gesture): void
  onPress(element: NamedElement): void
  onKey(key: DeviceKey): void
  onSend(value: string): void
  onCancel(): void
}

export interface ScreenViewProps {
  readonly t: Translate
  readonly state: ScreenState
  readonly now: number
  readonly frame: ConnectorPanelFrame
  readonly reaches: "vm" | "phone"
  readonly actions: ScreenActions
}

const KEY_ROW = ["back", "home", "recents", "backspace", "enter"] as const

const two = (value: number) => String(value).padStart(2, "0")

function clockTime(at: number): string {
  const time = new Date(at)
  return [time.getHours(), time.getMinutes(), time.getSeconds()].map(two).join(":")
}

function boundsOf(frame: ConnectorPanelFrame): CSSProperties | undefined {
  return frame.presentation === "side"
    ? undefined
    : ({ "--dsnd-max-height": frame.bounds.height } as CSSProperties)
}

interface PartProps {
  readonly t: Translate
  readonly state: ScreenState
  readonly can: Abilities
  readonly actions: ScreenActions
}

function StatusBar({ t, state, can, actions, notice }: PartProps & { notice: ScreenNotice }) {
  const live = notice.key === "live"
  const text = live ? t(`holder.${state.holder}`) : t(`screen.${notice.key}`, notice.params)
  return (
    <div className="dsnd-bar">
      <span className="dsnd-spoken" role="status">
        {live ? text : t(`screen.${notice.spoken}`)}
      </span>
      <span className="dsnd-status" aria-hidden="true">
        <span className="dsnd-dot" data-tone={live ? state.holder : notice.tone} />
        {text}
      </span>
      <span className="dsnd-spacer" />
      {state.frame !== null && (
        <span className="dsnd-time">
          {t("screen.takenAt", { time: clockTime(state.frame.takenAt) })}
        </span>
      )}
      {notice.reconnect && (
        <button type="button" className="dsnd-button" onClick={actions.onReconnect}>
          {t("screen.reconnect")}
        </button>
      )}
      {can.start && (
        <button type="button" className="dsnd-button dsnd-primary" onClick={actions.onStart}>
          {t("start")}
        </button>
      )}
      {can.take !== null && (
        <button
          type="button"
          className="dsnd-button dsnd-primary"
          data-dsnd-take=""
          onClick={actions.onTake}
        >
          {t(can.take)}
        </button>
      )}
      {can.release !== null && (
        <button
          type="button"
          className="dsnd-button dsnd-primary"
          data-dsnd-release=""
          onClick={actions.onRelease}
        >
          {t(can.release)}
        </button>
      )}
    </div>
  )
}

function RequestCard({ t, state, actions }: PartProps) {
  const { request, holder } = state
  if (request === null) return null
  return (
    <div className="dsnd-request" role={holder === "self" ? undefined : "alert"}>
      <span className="dsnd-request-title">{t("request.title")}</span>
      <span className="dsnd-request-reason">{request.reason}</span>
      {holder === "agent" && state.status === "connected" && (
        <button
          type="button"
          className="dsnd-button"
          data-dsnd-decline=""
          onClick={actions.onDecline}
        >
          {t("request.decline")}
        </button>
      )}
    </div>
  )
}

function Problem({
  t,
  problem,
}: {
  readonly t: Translate
  readonly problem: ScreenState["problem"]
}) {
  if (problem === null) return null
  const known = knownProblem(problem.code)
  return (
    <p className="dsnd-detail" role="alert" data-dsnd-problem={problem.code}>
      {known === undefined ? problem.message : t(`problem.${known}`)}
      {known === "take_failed" && ` (${problem.message})`}
    </p>
  )
}

function Keys({ t, can, actions }: PartProps) {
  return (
    <div className="dsnd-keys">
      {KEY_ROW.map((key) => (
        <button
          key={key}
          type="button"
          className="dsnd-button"
          data-dsnd-key={key}
          disabled={!can.keys}
          onClick={() => actions.onKey(key)}
        >
          {t(`key.${key}`)}
        </button>
      ))}
    </div>
  )
}

export function ScreenView({ t, state, now, frame, reaches, actions }: ScreenViewProps) {
  const notice = screenNotice(state, now)
  const can = abilitiesOf(state, now)
  const part = { t, state, can, actions }
  const self = state.holder === "self"
  return (
    <div
      className="dsnd-screen"
      style={boundsOf(frame)}
      data-dsnd-screen={notice.key}
      data-self={self || undefined}
    >
      <style>{SCREEN_CSS}</style>
      <StatusBar {...part} notice={notice} />
      <RequestCard {...part} />
      {notice.detail !== null && <p className="dsnd-detail">{notice.detail}</p>}
      <Problem t={t} problem={state.problem} />
      {state.typedNotes.map((note) => (
        <p key={note} className="dsnd-detail" role="status" data-dsnd-typed={note}>
          {t(`typed.${note}`)}
        </p>
      ))}
      {state.frame !== null && (
        <Outline t={t} frame={state.frame} touch={can.touch} onPress={actions.onPress} />
      )}
      <div className="dsnd-stage" data-secure={state.frame?.secure || undefined}>
        {state.frame === null ? (
          <span className="dsnd-empty" aria-hidden="true">
            {t(`screen.${notice.key}`, notice.params)}
          </span>
        ) : (
          <Picture
            t={t}
            still={state.frame}
            dim={notice.dim}
            touch={can.touch}
            onGesture={actions.onGesture}
          />
        )}
      </div>
      {self && (
        <>
          <Keys {...part} />
          <TextEntry
            t={t}
            state={state}
            enabled={can.type}
            now={now}
            onSend={actions.onSend}
            onCancel={actions.onCancel}
          />
          <p className="dsnd-detail" role="note">
            {t(`warning.${reaches}`)}
          </p>
        </>
      )}
    </div>
  )
}
