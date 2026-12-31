import type { PhoneCommand } from "../shared/pool"
import type { Translate } from "./dsh"
import type { QuestionKey } from "./questions"

export interface QuestionRowProps {
  readonly t: Translate
  readonly questions: readonly QuestionKey[]
  readonly action: PhoneCommand
  readonly busy: boolean
  onAct(): void
  onCancel(): void
}

export function QuestionRow({ t, questions, action, busy, onAct, onCancel }: QuestionRowProps) {
  return (
    <div className="dsph-line" role="alert">
      {questions.map((question) => (
        <p key={question} className="dsph-meta" data-tone="warning" data-dsph-question={question}>
          {t(question)}
        </p>
      ))}
      <button type="button" className="dsph-button" data-primary="" disabled={busy} onClick={onAct}>
        {t(`act.${action}`)}
      </button>
      <button type="button" className="dsph-button" onClick={onCancel}>
        {t("cancel")}
      </button>
    </div>
  )
}
