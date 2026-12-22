import { type RefObject, useEffect, useRef } from "react"
import { closesOnEscape, type EscapeState, escapeTargetOf } from "./escape-close"

export function useEscapeClose(
  shell: RefObject<HTMLElement | null>,
  state: EscapeState,
  close: () => void,
): void {
  const latest = useRef({ state, close })
  latest.current = { state, close }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = escapeTargetOf(event.target, shell.current)
      if (!closesOnEscape(event, target, latest.current.state)) return
      event.preventDefault()
      latest.current.close()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [shell])
}
