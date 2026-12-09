import type { ConnectionAuthority, ConnectionRecord } from "./domain"

export type AccountIdentity =
  | { readonly at: "provider"; readonly provider: string; readonly subject: string }
  | {
      readonly at: "server"
      readonly provider: string
      readonly server: string
      readonly subject: string
    }

export function identityOf(
  provider: string,
  subject: string,
  authority: ConnectionAuthority,
): AccountIdentity {
  switch (authority.kind) {
    case "oauth":
    case "managed":
    case "secret":
      return { at: "provider", provider, subject }
    case "credential":
      return { at: "server", provider, server: authority.server, subject }
  }
}

export function recordIdentity(record: ConnectionRecord): AccountIdentity {
  return identityOf(record.provider, record.account.subject, record.authority)
}

export function sameIdentity(left: AccountIdentity, right: AccountIdentity): boolean {
  if (left.provider !== right.provider || left.subject !== right.subject) return false
  switch (left.at) {
    case "provider":
      return right.at === "provider"
    case "server":
      return right.at === "server" && left.server === right.server
  }
}
