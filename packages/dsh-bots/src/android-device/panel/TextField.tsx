import type { KeyboardEvent } from "react"
import { TYPED_TEXT_LIMITS } from "../contract"
import { textProblem } from "../screen/text"
import type { ScreenState } from "./screen-session"
import type { Translate } from "./translate"

export interface TextFieldProps {
  readonly t: Translate
  readonly value: string
  readonly enabled: boolean
  readonly sending: ScreenState["sending"]
  readonly now: number
  onValue(value: string): void
  onSend(): void
  onCancel(): void
}

export interface PressedKey {
  readonly key: string
  readonly shiftKey: boolean
  readonly isComposing: boolean
  readonly keyCode: number
}

const CONVERTING = 229

export const sendsText = ({ key, shiftKey, isComposing, keyCode }: PressedKey): boolean =>
  key === "Enter" && !shiftKey && !isComposing && keyCode !== CONVERTING

export function TextField(props: TextFieldProps) {
  const { t, value, enabled, sending, now, onValue, onSend, onCancel } = props
  const problem = textProblem(value)
  const ready = enabled && problem === null
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { key, shiftKey, keyCode, nativeEvent } = event
    if (!sendsText({ key, shiftKey, keyCode, isComposing: nativeEvent.isComposing })) return
    event.preventDefault()
    if (ready) onSend()
  }
  return (
    <div className="dsnd-type">
      <textarea
        className="dsnd-text"
        rows={2}
        value={value}
        readOnly={sending !== null}
        placeholder={t("text.placeholder")}
        aria-label={t("text.placeholder")}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onValue(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {problem !== null && problem !== "empty" && (
        <p className="dsnd-detail" role="alert">
          {t(`text.${problem}`, {
            characters: TYPED_TEXT_LIMITS.characters,
            lineBreaks: TYPED_TEXT_LIMITS.lineBreaks,
          })}
        </p>
      )}
      <div className="dsnd-bar">
        <span className="dsnd-time">
          {sending === null
            ? t("text.left", { count: TYPED_TEXT_LIMITS.characters - value.length })
            : t(sending.cancelling ? "text.cancelling" : "text.sending", {
                seconds: Math.max(0, Math.floor((now - sending.startedAt) / 1_000)),
              })}
        </span>
        <span className="dsnd-spacer" />
        {sending !== null && (
          <button
            type="button"
            className="dsnd-button"
            data-dsnd-cancel=""
            disabled={sending.cancelling}
            onClick={onCancel}
          >
            {t("text.cancel")}
          </button>
        )}
        <button
          type="button"
          className="dsnd-button dsnd-primary"
          data-dsnd-send=""
          disabled={!ready}
          onClick={onSend}
        >
          {t("text.send")}
        </button>
      </div>
    </div>
  )
}
