import type { LoggedEvent } from "../conversations/history"

export const ASK_USER_QUESTION_TOOL = "ask_user_question"

export type QuestionCallEvent = Pick<LoggedEvent, "type" | "data">

interface OpenCall {
  readonly callId: string
  readonly questionIds: readonly string[]
}

export interface QuestionCalls {
  follow(sessionId: string, event: QuestionCallEvent): void
  callIdOf(sessionId: string, questionIds: readonly string[]): string | undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

function questionIdsOf(value: unknown): readonly string[] | undefined {
  if (typeof value !== "string") return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.questions)) return undefined
  const ids: string[] = []
  for (const question of parsed.questions) {
    if (!isRecord(question)) return undefined
    const id = stringOf(question.id)
    if (id === undefined) return undefined
    ids.push(id)
  }
  return ids
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

export function createQuestionCalls(): QuestionCalls {
  const open = new Map<string, readonly OpenCall[]>()
  const of = (sessionId: string) => open.get(sessionId) ?? []
  const put = (sessionId: string, calls: readonly OpenCall[]) => {
    if (calls.length === 0) open.delete(sessionId)
    else open.set(sessionId, calls)
  }
  return {
    follow(sessionId, event) {
      const data = event.data
      if (!isRecord(data)) return
      switch (event.type) {
        case "tool/call": {
          const callId = stringOf(data.callId)
          if (callId === undefined || stringOf(data.name) !== ASK_USER_QUESTION_TOOL) return
          const questionIds = questionIdsOf(data.arguments)
          if (questionIds === undefined) return
          put(sessionId, [
            ...of(sessionId).filter((call) => call.callId !== callId),
            { callId, questionIds },
          ])
          return
        }
        case "tool/result": {
          const message = isRecord(data.message) ? data.message : undefined
          const callId = message === undefined ? undefined : stringOf(message.toolCallId)
          if (callId === undefined) return
          put(
            sessionId,
            of(sessionId).filter((call) => call.callId !== callId),
          )
          return
        }
        case "turn/end":
          put(sessionId, [])
          return
        default:
          return
      }
    },
    callIdOf(sessionId, questionIds) {
      const [match, ...rest] = of(sessionId).filter((call) =>
        sameIds(call.questionIds, questionIds),
      )
      return match !== undefined && rest.length === 0 ? match.callId : undefined
    },
  }
}
