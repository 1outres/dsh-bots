import type { ConnectorPreviewField } from "@1outres/dsh-bot-core"

const MENTION = /(?:^|[^\w@])@([A-Za-z0-9_][A-Za-z0-9_.-]*)/g

export function mentionedLogins(text: string | undefined): readonly string[] {
  if (text === undefined) return []
  const logins = [...text.matchAll(MENTION)].map(([, login = ""]) => login.replace(/[.-]+$/, ""))
  return [...new Set(logins.filter((login) => login !== ""))]
}

export function mentionFields(text: string | undefined): ConnectorPreviewField[] {
  const logins = mentionedLogins(text)
  if (logins.length === 0) return []
  return [{ label: "Mentions (notified)", value: logins.map((login) => `@${login}`).join(", ") }]
}
