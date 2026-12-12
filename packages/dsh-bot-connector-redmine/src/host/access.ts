import type { BotConnectorRun } from "@loutres/dsh-bot-core"
import { connectionOf } from "@loutres/dsh-bot-mail"
import type { RedmineClient } from "./redmine/client"

export interface RedmineIdentity {
  readonly userId: number
}

export interface RedmineAccess {
  readonly server: string
  readonly me: RedmineIdentity
  readonly client: RedmineClient
}

export type RedmineRun = BotConnectorRun<RedmineAccess>

export const subjectOf = (userId: number): string => String(userId)

export function identityOf(subject: string): RedmineIdentity {
  if (!/^\d+$/.test(subject)) {
    throw new Error(`the account "${subject}" is not a Redmine user id`)
  }
  return { userId: Number(subject) }
}

export const accessOf = (run: RedmineRun): RedmineAccess => connectionOf(run).access
