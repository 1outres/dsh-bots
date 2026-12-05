import type {
  ConnectorJson,
  CredentialHttp,
  CredentialRequest,
  CredentialResponse,
} from "@1outres/dsh-bot-core"
import { OutlineError, type OutlineFailure } from "./failure"

export const OUTLINE_METHODS = [
  "auth.info",
  "documents.info",
  "documents.list",
  "documents.drafts",
  "documents.search",
  "documents.create",
  "documents.update",
  "documents.move",
  "documents.archive",
  "documents.restore",
  "documents.delete",
  "documents.memberships",
  "documents.group_memberships",
  "shares.info",
  "collections.list",
  "collections.info",
  "comments.list",
  "comments.info",
  "comments.create",
  "comments.update",
  "comments.delete",
  "attachments.create",
] as const

export type OutlineMethod = (typeof OUTLINE_METHODS)[number]

export const OUTLINE_REDIRECT_METHODS = ["attachments.redirect"] as const

export type OutlineRedirectMethod = (typeof OUTLINE_REDIRECT_METHODS)[number]

type OutlineRequestMethod = OutlineMethod | OutlineRedirectMethod

export type OutlineBody = { readonly [key: string]: ConnectorJson }

export type OutlineAnswer = Readonly<Record<string, unknown>>

export type OutlineReply =
  | { readonly kind: "answer"; readonly answer: OutlineAnswer }
  | { readonly kind: "no-content" }

export interface OutlineApi {
  call(method: OutlineMethod, body: OutlineBody, signal: AbortSignal): Promise<OutlineReply>
  redirect(method: OutlineRedirectMethod, body: OutlineBody, signal: AbortSignal): Promise<string>
}

export const MAX_ANSWER_BYTES = 32 * 1024 * 1024
export const CALL_TIMEOUT_MS = 30_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function jsonOf(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body))
  } catch {
    return undefined
  }
}

function retryAfterOf(headers: Readonly<Record<string, string>>): number | undefined {
  const value = headers["retry-after"]
  return value !== undefined && /^\d+$/.test(value.trim()) ? Number(value.trim()) : undefined
}

function errorFailure(response: CredentialResponse, answer: unknown): OutlineFailure {
  const { status } = response
  if (!isRecord(answer) || typeof answer.error !== "string" || typeof answer.message !== "string") {
    return { kind: "unreadable", status }
  }
  const { error, message } = answer
  if (status === 401) return { kind: "rejected", status, error, message }
  if (status === 403) return { kind: "denied", status, error, message }
  if (status === 409 && error === "document_conflict") return { kind: "conflict" }
  const retryAfterSeconds = retryAfterOf(response.headers)
  if (status === 429) return { kind: "limited", error, message, retryAfterSeconds }
  return { kind: "failed", status, error, message, retryAfterSeconds }
}

const NO_CONTENT = 204

export function replyOf(method: OutlineMethod, response: CredentialResponse): OutlineReply {
  const { status } = response
  if (status === NO_CONTENT) return { kind: "no-content" }
  if (status >= 300 && status < 400) {
    throw new OutlineError({ kind: "redirected", status, location: response.headers.location })
  }
  if (response.truncated) throw new OutlineError({ kind: "too-large", limit: MAX_ANSWER_BYTES })
  const answer = jsonOf(response.body)
  if (status < 200 || status >= 300) throw new OutlineError(errorFailure(response, answer))
  if (!isRecord(answer)) {
    throw new OutlineError({ kind: "unexpected", method, problem: "it is not a JSON object" })
  }
  if (answer.ok !== true) {
    throw new OutlineError({ kind: "unexpected", method, problem: "it does not say ok" })
  }
  return { kind: "answer", answer }
}

export function redirectOf(method: OutlineRedirectMethod, response: CredentialResponse): string {
  const { status } = response
  if (status >= 300 && status < 400) {
    const { location } = response.headers
    if (location === undefined || location === "") {
      throw new OutlineError({ kind: "unexpected", method, problem: "it has no location" })
    }
    return location
  }
  if (status < 200 || status >= 300) {
    throw new OutlineError(errorFailure(response, jsonOf(response.body)))
  }
  throw new OutlineError({ kind: "unexpected", method, problem: "it does not redirect" })
}

function requestOf(
  method: OutlineRequestMethod,
  body: OutlineBody,
): Omit<CredentialRequest, "signal"> {
  return {
    method: "POST",
    path: `/api/${method}`,
    headers: { accept: "application/json" },
    body: { kind: "json", value: body },
    maxResponseBytes: MAX_ANSWER_BYTES,
    timeoutMs: CALL_TIMEOUT_MS,
  }
}

export function createOutlineApi(http: CredentialHttp): OutlineApi {
  const send = (method: OutlineRequestMethod, body: OutlineBody, signal: AbortSignal) =>
    http.request({ ...requestOf(method, body), signal })
  return {
    async call(method, body, signal) {
      return replyOf(method, await send(method, body, signal))
    },
    async redirect(method, body, signal) {
      return redirectOf(method, await send(method, body, signal))
    },
  }
}
