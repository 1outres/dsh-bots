import type { ConnectionAccount } from "../../shared/connections"
import type { ConnectorSubject } from "../../shared/connectors"
import type { ConnectionAuthority, ConnectionRecord } from "./domain"
import { type AccountIdentity, identityOf, recordIdentity, sameIdentity } from "./identity"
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

export type SignInAccount =
  | { readonly kind: "verified"; readonly account: ConnectionAccount }
  | { readonly kind: "named"; readonly name: string }

export interface SignInCompletion {
  readonly provider: string
  readonly account: SignInAccount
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

export function namedAccountName(
  label: string | undefined,
  existing: ConnectionRecord | undefined,
): string {
  const name = label ?? existing?.account.displayName ?? existing?.label
  if (name === undefined) throw new Error("the account needs a name")
  return name
}

export const accountDescription = (account: ConnectionAccount) =>
  account.email === undefined ? account.subject : `${account.email} (${account.subject})`

export function createSignInCompletion(deps: SignInCompletionDeps): CompleteSignIn {
  return async (completion) => {
    const pinned =
      completion.connectionId === undefined ? undefined : deps.store.get(completion.connectionId)
    if (completion.connectionId !== undefined && pinned === undefined) {
      throw new Error("the connection was removed meanwhile")
    }
    let id: string
    let account: ConnectionAccount
    let previous: ConnectionRecord | undefined
    let identity: AccountIdentity | undefined
    switch (completion.account.kind) {
      case "named": {
        id = pinned?.id ?? deps.newConnectionId()
        account = { subject: id, displayName: completion.account.name }
        previous = pinned
        break
      }
      case "verified": {
        account = completion.account.account
        identity = identityOf(completion.provider, account.subject, completion.authority)
        if (pinned !== undefined && !sameIdentity(recordIdentity(pinned), identity)) {
          throw new Error(
            `you signed in as ${accountDescription(account)}, but this connection is ${accountDescription(pinned.account)}`,
          )
        }
        previous = pinned ?? deps.store.byAccount(identity)
        id = previous?.id ?? deps.newConnectionId()
        break
      }
    }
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
    if (identity !== undefined) {
      for (const removal of deps.store.removals()) {
        const tombstone = {
          at: "provider",
          provider: removal.provider,
          subject: removal.subject,
        } as const
        if (sameIdentity(tombstone, identity)) await deps.store.dropRemoval(removal.connectionId)
      }
    }
    if (completion.subject !== undefined && deps.exists(completion.subject)) {
      await deps.store.assign(completion.subject, id, true)
    }
    return record
  }
}
