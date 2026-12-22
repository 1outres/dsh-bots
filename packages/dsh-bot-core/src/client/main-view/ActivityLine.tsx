import { type ReactNode, useState } from "react"
import type { BotView } from "../../shared/bots"
import type { MainTurnActivity } from "../../shared/main-view"
import type { UseTurnChat } from "../dsh/chat"
import { IconChevronDown } from "../icons"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { durationText } from "./duration-text"
import { ProcessView } from "./ProcessView"
import { useTurnData } from "./use-turn-data"

export interface ActivityLineProps {
  readonly t: Translate
  readonly bot: BotView
  readonly format: LocaleFormat
  readonly item: MainTurnActivity
  readonly sessionId: string
  readonly useChat: UseTurnChat
  readonly trailing?: ReactNode
}

function ActivityRow(props: { readonly trailing: ReactNode; readonly children: ReactNode }) {
  if (props.trailing === undefined) return props.children
  return (
    <div className="dshb-mv-activity-row">
      {props.children}
      {props.trailing}
    </div>
  )
}

function ActivityText({ t, format, item }: Pick<ActivityLineProps, "t" | "format" | "item">) {
  return (
    <>
      <span>{format.count("mainView.activity", item.toolCalls)}</span>
      <span className="dshb-mv-flow-sep" aria-hidden="true" />
      <span>{durationText(t, Math.max(0, item.endedAt - item.startedAt - item.waitingMs))}</span>
    </>
  )
}

export function ActivityLine(props: ActivityLineProps) {
  const { item } = props
  return (
    <div className="dshb-mv-activity" data-dshb-main-view-item={item.id}>
      {props.sessionId === item.sessionId ? (
        <OpenableActivity {...props} />
      ) : (
        <ActivityRow trailing={props.trailing}>
          <div className="dshb-mv-activity-head">
            <ActivityText {...props} />
          </div>
        </ActivityRow>
      )}
    </div>
  )
}

function OpenableActivity(props: ActivityLineProps) {
  const { t, bot, item, useChat } = props
  const [open, setOpen] = useState(false)
  const loaded = useTurnData(useChat, item.turn, "tool-call").length > 0
  if (!loaded) {
    return (
      <ActivityRow trailing={props.trailing}>
        <div className="dshb-mv-activity-head">
          <ActivityText {...props} />
        </div>
      </ActivityRow>
    )
  }
  const label = open ? "mainView.progress.hide" : "mainView.progress.show"
  return (
    <>
      <ActivityRow trailing={props.trailing}>
        <button
          type="button"
          className="dshb-mv-activity-head"
          aria-expanded={open}
          aria-label={t(label, { name: bot.name })}
          onClick={() => setOpen(!open)}
        >
          <ActivityText {...props} />
          <span className="dshb-mv-chevron" aria-hidden="true">
            <IconChevronDown size={14} />
          </span>
        </button>
      </ActivityRow>
      {open && <ProcessView t={t} useChat={useChat} turn={item.turn} />}
    </>
  )
}
