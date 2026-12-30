import type { ConnectorPanelFrame, ConnectorPanelStream } from "@loutres/dsh-bot-core"
import { useEffect, useState, useSyncExternalStore } from "react"
import type { ScreenClock } from "../screen/contract"
import { SCREEN_STREAM } from "../screen/protocol"
import { ScreenView, type Translate } from "./ScreenView"
import { type ScreenPage, ScreenSession } from "./screen-session"

export interface ScreenPanelProps {
  readonly t: Translate
  readonly frame: ConnectorPanelFrame
  readonly openStream: (name: string) => ConnectorPanelStream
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

interface WatchedProps extends Pick<ScreenPanelProps, "t" | "frame"> {
  readonly session: ScreenSession
}

function Watched({ t, frame, session }: WatchedProps) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  return (
    <ScreenView
      t={t}
      state={state}
      now={useNow()}
      frame={frame}
      onReconnect={() => session.connect()}
    />
  )
}

export function ScreenPanel({ t, frame, openStream }: ScreenPanelProps) {
  const [session, setSession] = useState<ScreenSession>()
  useEffect(() => {
    const created = new ScreenSession({ open: () => openStream(SCREEN_STREAM), page, clock })
    setSession(created)
    return () => created.dispose()
  }, [openStream])
  return session === undefined ? null : <Watched t={t} frame={frame} session={session} />
}
