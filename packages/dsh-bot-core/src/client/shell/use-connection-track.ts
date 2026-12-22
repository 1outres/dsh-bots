import { useEffect, useState } from "react"
import { type ConnectionTrack, STEADY, trackConnection } from "./connection-track"
import type { ConnectionNotice } from "./shell-view"

const TICK_MS = 1000

export function useConnectionTrack(notice: ConnectionNotice | undefined): {
  readonly track: ConnectionTrack
  readonly now: number
} {
  const [state, setState] = useState(() => {
    const now = Date.now()
    return { track: trackConnection(STEADY, notice, now), now }
  })
  useEffect(() => {
    const now = Date.now()
    setState((current) => ({ track: trackConnection(current.track, notice, now), now }))
  }, [notice])
  const quiet = state.track.kind === "steady"
  useEffect(() => {
    if (quiet) return
    const timer = setInterval(() => {
      const now = Date.now()
      setState((current) => ({ track: trackConnection(current.track, notice, now), now }))
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [quiet, notice])
  return state
}
