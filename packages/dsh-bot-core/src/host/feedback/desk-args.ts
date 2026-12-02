import {
  FEEDBACK_KINDS,
  type FeedbackKind,
  type FeedbackStatus,
  isFeedbackKind,
  isFeedbackStatus,
} from "../../shared/feedback"
import { FEEDBACK_DESK_ACTIONS, FEEDBACK_DESK_LIST_STATUSES, needsIdText } from "./desk-texts"
import { STATUS_CHOICES } from "./views"

export class FeedbackDeskError extends Error {
  override readonly name = "FeedbackDeskError"
}

export type FeedbackDeskListStatus = (typeof FEEDBACK_DESK_LIST_STATUSES)[number]

export interface FeedbackDeskListArgs {
  readonly action: "list"
  readonly status: FeedbackDeskListStatus
  readonly bot?: string
  readonly kind?: FeedbackKind
}

export interface FeedbackDeskReadArgs {
  readonly action: "read"
  readonly id: string
}

export interface FeedbackDeskStatusArgs {
  readonly action: "set_status"
  readonly id: string
  readonly status: FeedbackStatus
}

export type FeedbackDeskArgs = FeedbackDeskListArgs | FeedbackDeskReadArgs | FeedbackDeskStatusArgs

const given = (value: unknown) => value !== undefined && value !== null

function listStatus(value: unknown): FeedbackDeskListStatus {
  if (!given(value)) return "open"
  if (!(FEEDBACK_DESK_LIST_STATUSES as readonly unknown[]).includes(value)) {
    throw new FeedbackDeskError(`status must be one of ${FEEDBACK_DESK_LIST_STATUSES.join(", ")}`)
  }
  return value as FeedbackDeskListStatus
}

function bot(value: unknown): { readonly bot?: string } {
  if (!given(value)) return {}
  const text = typeof value === "string" ? value.trim() : undefined
  if (text === undefined) throw new FeedbackDeskError("bot must be the id or the name of a bot")
  return text === "" ? {} : { bot: text }
}

function kind(value: unknown): { readonly kind?: FeedbackKind } {
  if (!given(value)) return {}
  if (!isFeedbackKind(value)) {
    throw new FeedbackDeskError(`kind must be one of ${FEEDBACK_KINDS.join(", ")}`)
  }
  return { kind: value }
}

function reportId(action: string, value: unknown): string {
  const id = typeof value === "string" ? value.trim() : ""
  if (id === "") throw new FeedbackDeskError(needsIdText(action))
  return id
}

function status(value: unknown): FeedbackStatus {
  if (!isFeedbackStatus(value)) throw new FeedbackDeskError(STATUS_CHOICES)
  return value
}

export function parseFeedbackDeskArgs(input: unknown): FeedbackDeskArgs {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new FeedbackDeskError("the arguments must be an object")
  }
  const args = input as Record<string, unknown>
  switch (args.action) {
    case "list":
      return {
        action: "list",
        status: listStatus(args.status),
        ...bot(args.bot),
        ...kind(args.kind),
      }
    case "read":
      return { action: "read", id: reportId("read", args.id) }
    case "set_status":
      return {
        action: "set_status",
        id: reportId("set_status", args.id),
        status: status(args.status),
      }
    default:
      throw new FeedbackDeskError(`action must be one of ${FEEDBACK_DESK_ACTIONS.join(", ")}`)
  }
}
