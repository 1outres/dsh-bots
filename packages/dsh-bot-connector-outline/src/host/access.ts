import type { BotConnectorRun } from "@1outres/dsh-bot-core"
import { connectionOf } from "@1outres/dsh-bot-mail"
import type { OutlineClient } from "./outline/client"
import type { Downloads } from "./outline/downloads"
import type { Uploads } from "./outline/uploads"

export interface OutlineIdentity {
  readonly teamId: string
  readonly userId: string
}

export interface OutlineAccess {
  readonly server: string
  readonly me: OutlineIdentity
  readonly client: OutlineClient
  readonly uploads: Uploads
  readonly downloads: Downloads
}

export type OutlineRun = BotConnectorRun<OutlineAccess>

export function subjectOf(identity: OutlineIdentity): string {
  return `${identity.teamId}:${identity.userId}`
}

export function identityOf(subject: string): OutlineIdentity {
  const parts = subject.split(":")
  const [teamId, userId] = parts
  if (
    parts.length !== 2 ||
    teamId === undefined ||
    userId === undefined ||
    teamId === "" ||
    userId === ""
  ) {
    throw new Error(`the account "${subject}" is not an Outline team and user`)
  }
  return { teamId, userId }
}

export const accessOf = (run: OutlineRun): OutlineAccess => connectionOf(run).access
