import type { ConnectorPanelFrame, ConnectorPanelStream } from "@loutres/dsh-bot-core"
import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import type { ScreenClock } from "../screen/contract"
import { SCREEN_STREAM } from "../screen/protocol"
import { holdsControl } from "./abilities"
import { type ScreenActions, ScreenView, type ScreenViewProps, type Translate } from "./ScreenView"
import { type ScreenPage, ScreenSession } from "./screen-session"

export interface ScreenPanelProps {
  readonly t: Translate
  readonly frame: ConnectorPanelFrame
  readonly openStream: (name: string) => ConnectorPanelStream
  readonly reaches: ScreenViewProps["reaches"]
  onHolding?(holding: boolean): void
}

const clock: ScreenClock = {
  now: () => Date.now(),
  later(ms, work) {
    const timer = setTimeout(work, ms)
    return () => clearTimeout(timer)
  },
}

const page: ScreenPage = {
  hidden: () => document.visibilityState === "hidden",
  onChange(listener) {
    document.addEventListener("visibilitychange", listener)
    return () => document.removeEventListener("visibilitychange", listener)
  },
}

function useNow(): number {
  const [now, setNow] = useState(clock.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(clock.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

interface WatchedProps extends Pick<ScreenPanelProps, "t" | "frame" | "reaches" | "onHolding"> {
  readonly session: ScreenSession
}

const actionsOf = (session: ScreenSession): ScreenActions => ({
  onReconnect: () => session.connect(),
  onTake: () => session.take(),
  onRelease: () => session.release(),
  onDecline: () => session.decline(),
  onStart: () => session.start(),
  onGesture: (gesture) => session.gesture(gesture),
  onPress: (element) => session.press(element),
  onKey: (key) => session.key(key),
  onSend: (value) => session.sendText(value),
  onCancel: () => session.cancelText(),
})

function Watched({ t, frame, reaches, session, onHolding }: WatchedProps) {
  const actions = useMemo(() => actionsOf(session), [session])
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const holding = holdsControl(state)
  useEffect(() => {
    onHolding?.(holding)
    return () => onHolding?.(false)
  }, [onHolding, holding])
  return (
    <ScreenView
      t={t}
      state={state}
      now={useNow()}
      frame={frame}
      reaches={reaches}
      actions={actions}
    />
  )
}

export function ScreenPanel({ t, frame, openStream, reaches, onHolding }: ScreenPanelProps) {
  const [session, setSession] = useState<ScreenSession>()
  useEffect(() => {
    const created = new ScreenSession({ open: () => openStream(SCREEN_STREAM), page, clock })
    setSession(created)
    return () => created.dispose()
  }, [openStream])
  return session === undefined ? null : (
    <Watched t={t} frame={frame} reaches={reaches} session={session} onHolding={onHolding} />
  )
}
