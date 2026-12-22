import type { BotView } from "../../shared/bots"
import type { MainBotQuestion } from "../../shared/main-view"
import type { Translate } from "../types"

export function QuestionCard(props: {
  readonly t: Translate
  readonly bot: BotView
  readonly item: MainBotQuestion
  readonly answered: boolean
}) {
  const { t, bot, item, answered } = props
  if (!answered) {
    return (
      <p
        className="dshb-mv-question-pending"
        data-dshb-main-view-item={item.id}
        data-dshb-main-view-question-pending=""
      >
        {t("mainView.question.answerBelow")}
      </p>
    )
  }
  return (
    <section
      className="dshb-mv-question"
      aria-label={t("mainView.question.label", { name: bot.name })}
      data-dshb-main-view-item={item.id}
    >
      {item.questions.map((question) => (
        <div key={question.id} className="dshb-mv-question-part">
          {question.header !== undefined && (
            <span className="dshb-mv-question-header">{question.header}</span>
          )}
          <p className="dshb-mv-question-text">{question.question}</p>
          {question.multiSelect && (
            <span className="dshb-mv-question-hint">{t("mainView.question.multiple")}</span>
          )}
          <ul className="dshb-mv-options">
            {question.options.map((option) => (
              <li key={option.label} className="dshb-mv-option" aria-disabled="true">
                <span
                  className="dshb-mv-option-mark"
                  data-multiple={question.multiSelect ? "" : undefined}
                  aria-hidden="true"
                />
                <span className="dshb-mv-option-label">{option.label}</span>
                {option.description !== undefined && (
                  <span className="dshb-mv-option-description">{option.description}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
