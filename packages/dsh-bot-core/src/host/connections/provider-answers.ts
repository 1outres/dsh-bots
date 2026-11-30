import type { ConnectionAccount } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"

const MAX_TEXT = 2000

export function textOf(value: unknown, what: string): ConnectorText {
  if (typeof value !== "object" || value === null) throw new Error(`${what} is not text`)
  const { en, ja } = value as { en?: unknown; ja?: unknown }
  if (typeof en !== "string" || en.length > MAX_TEXT) throw new Error(`${what} is not text`)
  if (ja === undefined) return { en }
  if (typeof ja !== "string" || ja.length > MAX_TEXT) throw new Error(`${what} is not text`)
  return { en, ja }
}

export function accountOf(input: unknown): ConnectionAccount {
  if (typeof input !== "object" || input === null) throw new Error("the provider gave no account")
  const { subject, email, displayName } = input as Record<string, unknown>
  if (typeof subject !== "string" || subject === "") {
    throw new Error("the provider gave an account without a subject")
  }
  if (email !== undefined && typeof email !== "string") {
    throw new Error("the provider gave an email that is not text")
  }
  if (displayName !== undefined && typeof displayName !== "string") {
    throw new Error("the provider gave a name that is not text")
  }
  return {
    subject,
    ...(email === undefined ? {} : { email }),
    ...(displayName === undefined ? {} : { displayName }),
  }
}
