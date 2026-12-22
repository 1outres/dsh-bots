import {
  isRetryableFailure,
  type MainInputFailure,
  type MainInputSubmission,
} from "../../shared/main-input"
import type { FailureKind } from "../failure-kind"

export type UploadProblem =
  | { readonly kind: "host"; readonly failure: MainInputFailure }
  | { readonly kind: FailureKind }

export type DraftAttachmentStatus =
  | { readonly kind: "uploading"; readonly sent: number }
  | { readonly kind: "ready"; readonly attachmentId: string }
  | { readonly kind: "failed"; readonly problem: UploadProblem; readonly retryable: boolean }

export interface DraftAttachment {
  readonly key: string
  readonly name: string
  readonly mediaType: string
  readonly bytes: number
  readonly preview?: string
  readonly status: DraftAttachmentStatus
}

export interface MainDraft {
  readonly text: string
  readonly attachments: readonly DraftAttachment[]
}

export const EMPTY_DRAFT: MainDraft = { text: "", attachments: [] }

export type Sendable =
  | {
      readonly ok: true
      readonly submission: Omit<MainInputSubmission, "requestId">
    }
  | { readonly ok: false; readonly reason: "empty" | "uploading" | "failed" }

export const withText = (draft: MainDraft, text: string): MainDraft => ({ ...draft, text })

export const withAttachments = (
  draft: MainDraft,
  added: readonly DraftAttachment[],
): MainDraft => ({ ...draft, attachments: [...draft.attachments, ...added] })

const updated = (draft: MainDraft, key: string, status: DraftAttachmentStatus): MainDraft => ({
  ...draft,
  attachments: draft.attachments.map((attachment) =>
    attachment.key === key ? { ...attachment, status } : attachment,
  ),
})

export const uploadProgressed = (draft: MainDraft, key: string, sent: number): MainDraft =>
  updated(draft, key, { kind: "uploading", sent })

export const uploadStaged = (draft: MainDraft, key: string, attachmentId: string): MainDraft =>
  updated(draft, key, { kind: "ready", attachmentId })

export const retryableOf = (problem: UploadProblem): boolean =>
  problem.kind === "host" ? isRetryableFailure(problem.failure.code) : problem.kind !== "refused"

export const hostProblem = (failure: MainInputFailure): UploadProblem => ({
  kind: "host",
  failure,
})

export const connectionProblem: UploadProblem = { kind: "connection" }

export const uploadFailed = (draft: MainDraft, key: string, problem: UploadProblem): MainDraft =>
  updated(draft, key, { kind: "failed", problem, retryable: retryableOf(problem) })

export const uploadRestarted = (draft: MainDraft, key: string): MainDraft =>
  updated(draft, key, { kind: "uploading", sent: 0 })

export const withoutAttachment = (draft: MainDraft, key: string): MainDraft => ({
  ...draft,
  attachments: draft.attachments.filter((attachment) => attachment.key !== key),
})

export function sendableOf(draft: MainDraft): Sendable {
  const text = draft.text.trim()
  if (text.length === 0 && draft.attachments.length === 0) return { ok: false, reason: "empty" }
  if (draft.attachments.some((attachment) => attachment.status.kind === "failed")) {
    return { ok: false, reason: "failed" }
  }
  const attachments: string[] = []
  for (const attachment of draft.attachments) {
    if (attachment.status.kind !== "ready") return { ok: false, reason: "uploading" }
    attachments.push(attachment.status.attachmentId)
  }
  return { ok: true, submission: { text, attachments } }
}

export const isImage = (attachment: Pick<DraftAttachment, "mediaType">) =>
  attachment.mediaType.startsWith("image/")
