import { formatBytes } from "../../shared/bytes"
import type { MainInputFailure } from "../../shared/main-input"
import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import type { UploadProblem } from "./draft"

type PlainCode =
  | "not-owner"
  | "unknown-bot"
  | "no-main-session"
  | "closed"
  | "empty"
  | "unknown-attachment"
  | "environment-unavailable"
  | "save-failed"
  | "rejected"

const PLAIN_TEXT: { readonly [Code in PlainCode]: MessageKey } = {
  "not-owner": "mainComposer.failure.not-owner",
  "unknown-bot": "mainComposer.failure.unknown-bot",
  "no-main-session": "mainComposer.failure.no-main-session",
  closed: "mainComposer.failure.closed",
  empty: "mainComposer.failure.empty",
  "unknown-attachment": "mainComposer.failure.unknown-attachment",
  "environment-unavailable": "mainComposer.failure.environment-unavailable",
  "save-failed": "mainComposer.failure.save-failed",
  rejected: "mainComposer.failure.rejected",
}

export function failureText(t: Translate, failure: MainInputFailure): string {
  switch (failure.code) {
    case "too-large":
      return t("mainComposer.failure.too-large", {
        name: failure.values.name,
        size: formatBytes(failure.values.bytes),
        limit: formatBytes(failure.values.limit),
      })
    case "too-large-total":
      return t("mainComposer.failure.too-large-total", {
        size: formatBytes(failure.values.bytes),
        limit: formatBytes(failure.values.limit),
      })
    case "too-many-attachments":
      return t("mainComposer.failure.too-many-attachments", { limit: failure.values.limit })
    case "too-many-images":
      return t("mainComposer.failure.too-many-images", { limit: failure.values.limit })
    case "unreadable":
      return t("mainComposer.failure.unreadable", { name: failure.values.name })
    case "incomplete-attachment":
      return t("mainComposer.failure.incomplete-attachment", { name: failure.values.name })
    case "not-owner":
    case "unknown-bot":
    case "no-main-session":
    case "closed":
    case "empty":
    case "unknown-attachment":
    case "environment-unavailable":
    case "save-failed":
    case "rejected":
      return t(PLAIN_TEXT[failure.code])
  }
}

export const connectionFailureText = (t: Translate): string => t("mainComposer.failure.connection")

export const problemText = (t: Translate, problem: UploadProblem): string =>
  problem.kind === "connection" ? connectionFailureText(t) : failureText(t, problem.failure)
