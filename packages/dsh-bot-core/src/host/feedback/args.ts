import {
  FEEDBACK_KINDS,
  FEEDBACK_LIMITS,
  FEEDBACK_NAME_PATTERN,
  type FeedbackKind,
} from "../../shared/feedback"
import { FEEDBACK_ACTIONS } from "./texts"

export class FeedbackToolError extends Error {
  override readonly name = "FeedbackToolError"
}

export interface FeedbackReportArgs {
  readonly action: "report"
  readonly kind: FeedbackKind
  readonly title: string
  readonly tried: string
  readonly happened: string
  readonly workaround?: string
  readonly wanted: string
  readonly tools: readonly string[]
  readonly connectors: readonly string[]
}

export interface FeedbackAppendArgs {
  readonly action: "append"
  readonly id: string
  readonly happened: string
  readonly workaround?: string
}

export type FeedbackToolArgs = { readonly action: "list" } | FeedbackReportArgs | FeedbackAppendArgs

const characters = (text: string) => [...text].length

const normalized = (value: unknown) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : undefined

function requiredText(args: Record<string, unknown>, key: string, max: number): string {
  const text = normalized(args[key])
  if (text === undefined || text === "") throw new FeedbackToolError(`${key} must not be empty`)
  if (characters(text) > max) {
    throw new FeedbackToolError(`${key} is longer than ${max} characters`)
  }
  return text
}

function optionalText(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined || value === null) return undefined
  const text = normalized(value)
  if (text === undefined) throw new FeedbackToolError(`${key} must be text`)
  if (characters(text) > FEEDBACK_LIMITS.text) {
    throw new FeedbackToolError(`${key} is longer than ${FEEDBACK_LIMITS.text} characters`)
  }
  return text === "" ? undefined : text
}

const withWorkaround = (workaround: string | undefined) =>
  workaround === undefined ? {} : { workaround }

function names(
  args: Record<string, unknown>,
  key: "tools" | "connectors",
  check: (name: string) => string | undefined,
): readonly string[] {
  const value = args[key]
  if (value === undefined || value === null) return []
  const noun = key === "tools" ? "tool names" : "connector ids"
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new FeedbackToolError(`${key} must be a list of ${noun}`)
  }
  const unique = [...new Set((value as string[]).map((item) => item.trim()))]
  if (unique.length > FEEDBACK_LIMITS.names) {
    throw new FeedbackToolError(`${key} lists more than ${FEEDBACK_LIMITS.names} names`)
  }
  for (const name of unique) {
    const problem = check(name)
    if (problem !== undefined) throw new FeedbackToolError(`${key} has ${problem}: "${name}"`)
  }
  return unique
}

function title(args: Record<string, unknown>): string {
  const text = normalized(args.title)
  if (text === undefined || text === "") throw new FeedbackToolError("title must not be empty")
  if (text.includes("\n")) throw new FeedbackToolError("title must be one line")
  if (characters(text) > FEEDBACK_LIMITS.title) {
    throw new FeedbackToolError(`title is longer than ${FEEDBACK_LIMITS.title} characters`)
  }
  return text
}

function kind(value: unknown): FeedbackKind {
  if (typeof value !== "string" || !(FEEDBACK_KINDS as readonly string[]).includes(value)) {
    throw new FeedbackToolError(`kind must be one of ${FEEDBACK_KINDS.join(", ")}`)
  }
  return value as FeedbackKind
}

export function parseFeedbackArgs(
  input: unknown,
  connector: (connectorId: string) => boolean,
): FeedbackToolArgs {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new FeedbackToolError("the arguments must be an object")
  }
  const args = input as Record<string, unknown>
  switch (args.action) {
    case "list":
      return { action: "list" }
    case "report":
      return {
        action: "report",
        kind: kind(args.kind),
        title: title(args),
        tried: requiredText(args, "tried", FEEDBACK_LIMITS.text),
        happened: requiredText(args, "happened", FEEDBACK_LIMITS.text),
        ...withWorkaround(optionalText(args, "workaround")),
        wanted: requiredText(args, "wanted", FEEDBACK_LIMITS.text),
        tools: names(args, "tools", (name) =>
          FEEDBACK_NAME_PATTERN.test(name) ? undefined : "a name that is not a tool name",
        ),
        connectors: names(args, "connectors", (name) =>
          connector(name) ? undefined : "an id that is not an installed connector",
        ),
      }
    case "append": {
      const id = typeof args.id === "string" ? args.id.trim() : ""
      if (id === "") throw new FeedbackToolError("append needs the id of one of your open reports")
      return {
        action: "append",
        id,
        happened: requiredText(args, "happened", FEEDBACK_LIMITS.text),
        ...withWorkaround(optionalText(args, "workaround")),
      }
    }
    default:
      throw new FeedbackToolError(`action must be one of ${FEEDBACK_ACTIONS.join(", ")}`)
  }
}
