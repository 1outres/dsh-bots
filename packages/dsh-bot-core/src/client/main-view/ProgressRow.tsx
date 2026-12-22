import { useState } from "react"
import type { BotView } from "../../shared/bots"
import type { MainRunningTurn } from "../../shared/main-view"
import { Avatar } from "../Avatar"
import type { UseTurnChat } from "../dsh/chat"
import { useNow } from "../hooks"
import { IconChevronDown } from "../icons"
import type { Translate } from "../types"
import { durationText } from "./duration-text"
import { ProcessView } from "./ProcessView"
import { stepText } from "./step-text"
import type { LiveTurn } from "./use-live-turn"

export const MIN_RUN_MS = 1000

export interface ProgressRowProps {
  readonly t: Translate
  readonly bot: BotView
  readonly running: MainRunningTurn
  readonly live: LiveTurn
  readonly paused: boolean
  readonly useChat: UseTurnChat
}

export function ProgressRow(props: ProgressRowProps) {
  const { t, bot, running, live } = props
  const now = useNow(!props.paused)
  const [open, setOpen] = useState(false)
  const text = props.paused ? t("mainView.progress.waiting") : stepText(t, live.step)
  const elapsed = durationText(t, Math.max(MIN_RUN_MS, now - running.startedAt))
  const label = open ? "mainView.progress.hide" : "mainView.progress.show"
  const head = (
    <>
      <span className="dshb-mv-progress-text">{text}</span>
      <span className="dshb-mv-flow-sep" aria-hidden="true" />
      <span className="dshb-mv-progress-time">{elapsed}</span>
    </>
  )
  return (
    <div
      className="dshb-mv-progress"
      role="status"
      data-open={open ? "" : undefined}
      data-paused={props.paused ? "" : undefined}
      data-dshb-main-view-progress=""
    >
      <span className="dshb-mv-avatar">
        <Avatar avatar={bot.avatar} size={28} />
      </span>
      <div className="dshb-mv-progress-body">
        {live.openable ? (
          <button
            type="button"
            className="dshb-mv-progress-head"
            aria-expanded={open}
            aria-label={t(label, { name: bot.name })}
            onClick={() => setOpen(!open)}
          >
            {head}
            <span className="dshb-mv-chevron" aria-hidden="true">
              <IconChevronDown size={14} />
            </span>
          </button>
        ) : (
          <div className="dshb-mv-progress-head">{head}</div>
        )}
        {open && live.openable && <ProcessView t={t} useChat={props.useChat} turn={running.turn} />}
      </div>
    </div>
  )
}
