import type { ConnectorPanelFrame, ConnectorPanelStream } from "@loutres/dsh-bot-core"
import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react"
import { ScreenPanel } from "../../android-device/entries/screen-panel"
import { POOL_STREAM } from "../shared/connector"
import type { Translate } from "./dsh"
import { LeaveQuestion, PhoneTabs } from "./PhoneTabs"
import { PoolPanelView } from "./PoolPanelView"
import { PoolSession } from "./pool-session"
import { PANEL_CSS } from "./styles"
import { firstTab, type PhoneTab, tabChange } from "./tabs"

export interface PhonePanelProps {
  readonly t: Translate
  readonly frame: ConnectorPanelFrame
  readonly openStream: (name: string) => ConnectorPanelStream
}

function frameStyle(frame: ConnectorPanelFrame): CSSProperties | undefined {
  if (frame.presentation === "side") return undefined
  return {
    "--dsph-max-width": frame.bounds.width,
    "--dsph-max-height": frame.bounds.height,
  } as CSSProperties
}

interface ConnectedProps extends PhonePanelProps {
  readonly session: PoolSession
}

function Connected({ t, frame, openStream, session }: ConnectedProps) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const [tab, setTab] = useState<PhoneTab | null>(null)
  const [holding, setHolding] = useState(false)
  const [asking, setAsking] = useState(false)
  const first = firstTab(state)
  const shown = tab ?? "manage"
  useEffect(() => {
    if (first !== null) setTab((chosen) => chosen ?? first)
  }, [first])
  const goTo = (wanted: PhoneTab) => {
    const change = tabChange(shown, wanted, holding)
    if (change === "switch") setTab(wanted)
    setAsking(change === "ask")
  }
  return (
    <PhoneTabs t={t} tab={shown} onTab={goTo}>
      {asking && holding && (
        <LeaveQuestion
          t={t}
          onLeave={() => {
            setAsking(false)
            setTab("manage")
          }}
          onStay={() => setAsking(false)}
        />
      )}
      {shown === "screen" ? (
        <ScreenPanel
          t={t}
          frame={frame}
          openStream={openStream}
          reaches="phone"
          onHolding={setHolding}
        />
      ) : (
        <PoolPanelView
          t={t}
          state={state}
          onAct={(command) => session.act(command)}
          onReconnect={() => session.connect()}
        />
      )}
    </PhoneTabs>
  )
}

export function PhonePanel({ t, frame, openStream }: PhonePanelProps) {
  const [session, setSession] = useState<PoolSession>()
  useEffect(() => {
    const created = new PoolSession(() => openStream(POOL_STREAM))
    setSession(created)
    return () => created.dispose()
  }, [openStream])
  return (
    <div className="dsph-panel" style={frameStyle(frame)}>
      <style>{PANEL_CSS}</style>
      {session !== undefined && (
        <Connected t={t} frame={frame} openStream={openStream} session={session} />
      )}
    </div>
  )
}
