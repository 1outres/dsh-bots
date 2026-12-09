import type { MainBotQuestion, MainQuestionAnswer } from "../../shared/main-view"
import type { LocaleFormat } from "../locale-format"
import type { Translate } from "../types"
import { type AnswerLine, answerLines } from "./answers"
import { authorName, MessageTime, routeOf } from "./message-parts"

export function AnswerRow(props: {
  readonly t: Translate
  readonly format: LocaleFormat
  readonly item: MainQuestionAnswer
  readonly question: MainBotQuestion | undefined
}) {
  const { t, format, item } = props
  const { outcome } = item
  if (outcome.kind === "unanswered") {
    return (
      <p
        className="dshb-mv-turn"
        data-outcome="unanswered"
        title={outcome.message}
        data-dshb-main-view-item={item.id}
      >
        <span className="dshb-mv-turn-dot" aria-hidden="true" />
        {t("mainView.unanswered")}
      </p>
    )
  }
  const { author } = outcome
  const lines = answerLines(outcome.answers, props.question)
  return (
    <section
      className="dshb-mv-person"
      data-dshb-main-view-person={author?.kind ?? "unknown"}
      data-dshb-main-view-answer=""
    >
      <header className="dshb-mv-meta">
        <span className="dshb-mv-name">
          {author === undefined ? t("mainView.answer.label") : authorName(t, author)}
        </span>
        {author !== undefined && <span className="dshb-mv-route">{routeOf(t, author)}</span>}
        <MessageTime format={format} at={item.at} />
      </header>
      <div className="dshb-mv-message" data-dshb-main-view-item={item.id}>
        <div className="dshb-mv-bubble">
          {lines.map((line) => (
            <AnswerText key={line.id} t={t} line={line} />
          ))}
        </div>
      </div>
    </section>
  )
}

function AnswerText({ t, line }: { readonly t: Translate; readonly line: AnswerLine }) {
  const answer = line.parts.join(t("mainView.answer.join"))
  return (
    <p className="dshb-mv-answer-line">
      {line.header === undefined
        ? answer
        : t("mainView.answer.line", { header: line.header, answer })}
    </p>
  )
}
