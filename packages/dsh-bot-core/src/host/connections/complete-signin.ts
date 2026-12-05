import type { ConnectionAccount } from "../../shared/connections"
import type { ConnectorSubject } from "../../shared/connectors"
import type { ConnectionAuthority, ConnectionRecord } from "./domain"
import { identityOf, recordIdentity, sameIdentity } from "./identity"
import type { ConnectionStore } from "./store"
import { messageOf } from "./texts"

export interface SignInCompletionDeps {
  store: Pick<ConnectionStore, "get" | "byAccount" | "put" | "assign" | "removals" | "dropRemoval">
  senders: { start(connectionId: string): Promise<void> }
  exists(subject: ConnectorSubject): boolean
  newConnectionId(): string
  now(): number
}

export interface SignInSecrets {
  keep(connectionId: string): Promise<void>
  drop(connectionId: string): Promise<void>
}

export interface SignInCompletion {
  readonly provider: string
  readonly account: ConnectionAccount
  readonly authority: ConnectionAuthority
  readonly connectionId?: string
  readonly label?: string
  readonly suggestedLabel: string
  readonly subject?: ConnectorSubject
  services(previous: ConnectionRecord | undefined): readonly string[]
  readonly secrets?: SignInSecrets
}

export type CompleteSignIn = (completion: SignInCompletion) => Promise<ConnectionRecord>

export const accountNameOf = (account: ConnectionAccount) => account.email ?? account.subject

export const accountDescription = (account: ConnectionAccount) =>
  account.email === undefined ? account.subject : `${account.email} (${account.subject})`

export function createSignInCompletion(deps: SignInCompletionDeps): CompleteSignIn {
  return async (completion) => {
    const { account } = completion
    const identity = identityOf(completion.provider, account.subject, completion.authority)
    const pinned =
      completion.connectionId === undefined ? undefined : deps.store.get(completion.connectionId)
    if (completion.connectionId !== undefined) {
      if (pinned === undefined) throw new Error("the connection was removed meanwhile")
      if (!sameIdentity(recordIdentity(pinned), identity)) {
        throw new Error(
          `you signed in as ${accountDescription(account)}, but this connection is ${accountDescription(pinned.account)}`,
        )
      }
    }
    const previous = pinned ?? deps.store.byAccount(identity)
    const id = previous?.id ?? deps.newConnectionId()
    const now = deps.now()
    await completion.secrets?.keep(id)
    const record: ConnectionRecord = {
      id,
      provider: completion.provider,
      services: [...completion.services(previous)],
      label: completion.label ?? previous?.label ?? completion.suggestedLabel,
      account,
      authority: completion.authority,
      status: "active",
      createdAt: previous?.createdAt ?? now,
      authorizedAt: previous === undefined ? now : Math.max(now, previous.authorizedAt + 1),
    }
    try {
      if (previous === undefined) await deps.senders.start(id)
      await deps.store.put(record)
    } catch (error) {
      if (previous === undefined && completion.secrets !== undefined) {
        await completion.secrets.drop(id).catch((dropped: unknown) => {
          throw new Error(
            `${messageOf(error)}; its stored secret could not be removed either: ${messageOf(dropped)}`,
          )
        })
      }
      throw error
    }
    for (const removal of deps.store.removals()) {
      const tombstone = {
        at: "provider",
        provider: removal.provider,
        subject: removal.subject,
      } as const
      if (sameIdentity(tombstone, identity)) await deps.store.dropRemoval(removal.connectionId)
    }
    if (completion.subject !== undefined && deps.exists(completion.subject)) {
      await deps.store.assign(completion.subject, id, true)
    }
    return record
  }
}
