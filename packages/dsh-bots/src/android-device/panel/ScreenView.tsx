import type { ConnectorPanelFrame } from "@loutres/dsh-bot-core"
import type { CSSProperties } from "react"
import type { StillFrame } from "../screen/contract"
import { screenNotice } from "./screen-notice"
import type { ScreenState } from "./screen-session"
import { SCREEN_CSS } from "./styles"

export type Translate = (key: string, params?: Record<string, unknown>) => string

export interface ScreenViewProps {
  readonly t: Translate
  readonly state: ScreenState
  readonly now: number
  readonly frame: ConnectorPanelFrame
  onReconnect(): void
}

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

function Picture({
  t,
  still,
  dim,
}: {
  readonly t: Translate
  readonly still: StillFrame
  readonly dim: boolean
}) {
  return (
    <img
      className="dsnd-picture"
      data-dim={dim || undefined}
      src={`data:${still.mediaType};base64,${still.data}`}
      width={still.width}
      height={still.height}
      alt={t("screen.alt")}
    />
  )
}

export function ScreenView({ t, state, now, frame, onReconnect }: ScreenViewProps) {
  const notice = screenNotice(state, now)
  const text = t(`screen.${notice.key}`, notice.params)
  return (
    <div className="dsnd-screen" style={boundsOf(frame)} data-dsnd-screen={notice.key}>
      <style>{SCREEN_CSS}</style>
      <div className="dsnd-bar">
        <span className="dsnd-spoken" role="status">
          {t(`screen.${notice.spoken}`)}
        </span>
        <span className="dsnd-status" aria-hidden="true">
          <span className="dsnd-dot" data-tone={notice.tone} />
          {text}
        </span>
        <span className="dsnd-spacer" />
        {state.frame !== null && (
          <span className="dsnd-time">
            {t("screen.takenAt", { time: clockTime(state.frame.takenAt) })}
          </span>
        )}
        {notice.reconnect && (
          <button type="button" className="dsnd-button" onClick={onReconnect}>
            {t("screen.reconnect")}
          </button>
        )}
      </div>
      {notice.detail !== null && <p className="dsnd-detail">{notice.detail}</p>}
      <div className="dsnd-stage">
        {state.frame === null ? (
          <span className="dsnd-empty" aria-hidden="true">
            {text}
          </span>
        ) : (
          <Picture t={t} still={state.frame} dim={notice.dim} />
        )}
      </div>
    </div>
  )
}
