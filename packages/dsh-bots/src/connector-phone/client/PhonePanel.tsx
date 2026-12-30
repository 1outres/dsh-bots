import type { ConnectorPanelFrame, ConnectorPanelStream } from "@loutres/dsh-bot-core"
import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react"
import { POOL_STREAM } from "../shared/connector"
import type { Translate } from "./dsh"
import { PoolPanelView } from "./PoolPanelView"
import { PoolSession } from "./pool-session"
import { PANEL_CSS } from "./styles"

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

function Connected({ t, session }: { readonly t: Translate; readonly session: PoolSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  return (
    <PoolPanelView
      t={t}
      state={state}
      onAct={(command) => session.act(command)}
      onReconnect={() => session.connect()}
    />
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
      {session !== undefined && <Connected t={t} session={session} />}
    </div>
  )
}
