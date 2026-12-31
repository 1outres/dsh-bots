import { useEffect, useRef, useState } from "react"
import type { ScreenState } from "./screen-session"
import { TextField } from "./TextField"
import type { Translate } from "./translate"

export interface TextEntryProps {
  readonly t: Translate
  readonly state: Pick<ScreenState, "sending" | "typedId">
  readonly enabled: boolean
  readonly now: number
  onSend(value: string): void
  onCancel(): void
}

export function TextEntry({ t, state, enabled, now, onSend, onCancel }: TextEntryProps) {
  const [value, setValue] = useState("")
  const cleared = useRef(state.typedId)
  useEffect(() => {
    if (state.typedId === cleared.current) return
    cleared.current = state.typedId
    setValue("")
  }, [state.typedId])
  return (
    <TextField
      t={t}
      value={value}
      enabled={enabled}
      sending={state.sending}
      now={now}
      onValue={setValue}
      onSend={() => onSend(value)}
      onCancel={onCancel}
    />
  )
}
