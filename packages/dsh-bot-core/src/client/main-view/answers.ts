import type {
  MainAnswerAuthor,
  MainBotQuestion,
  MainQuestionAnswerPart,
  MainTimelineItem,
} from "../../shared/main-view"
import type { Translate } from "../types"

export interface AnswerAuthorLine {
  readonly name: string
  readonly route?: string
}

export function answerAuthorLine(
  t: Translate,
  author: MainAnswerAuthor | undefined,
): AnswerAuthorLine {
  if (author === undefined) return { name: t("mainView.answer.label") }
  if (author.kind === "channel") return { name: author.channel }
  return { name: t("mainView.you"), route: t("mainView.web") }
}

export interface AnswerLine {
  readonly id: string
  readonly header: string | undefined
  readonly parts: readonly string[]
}

export function answerText(t: Translate, line: AnswerLine): string {
  const answer =
    line.parts.length === 0
      ? t("mainView.answer.skipped")
      : line.parts.join(t("mainView.answer.join"))
  return line.header === undefined
    ? answer
    : t("mainView.answer.line", { header: line.header, answer })
}

export function questionsByCall(
  items: readonly MainTimelineItem[],
): ReadonlyMap<string, MainBotQuestion> {
  return new Map(
    items.flatMap((item): [string, MainBotQuestion][] =>
      item.kind === "question" ? [[item.callId, item]] : [],
    ),
  )
}

export function answerLines(
  parts: readonly MainQuestionAnswerPart[],
  question: MainBotQuestion | undefined,
): readonly AnswerLine[] {
  return parts.map((part) => {
    const asked = question?.questions.find((candidate) => candidate.id === part.id)
    const custom = part.custom === undefined || part.custom === "" ? [] : [part.custom]
    return {
      id: part.id,
      header: asked === undefined ? undefined : (asked.header ?? asked.question),
      parts: [...part.selected, ...custom],
    }
  })
}
