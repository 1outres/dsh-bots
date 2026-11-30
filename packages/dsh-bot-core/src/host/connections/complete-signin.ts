import type { ConnectionAccount } from "../../shared/connections"
import type { ConnectionAuthority, ConnectionRecord } from "./domain"
import type { ConnectionStore } from "./store"

export interface SignInCompletionDeps {
  store: Pick<ConnectionStore, "get" | "byAccount" | "put" | "assign" | "removals" | "dropRemoval">
  senders: { start(connectionId: string): Promise<void> }
  exists(botId: string): boolean
  newConnectionId(): string
  now(): number
}

export interface SignInCompletion {
  readonly provider: string
  readonly account: ConnectionAccount
  readonly authority: ConnectionAuthority
  readonly connectionId?: string
  readonly label?: string
  readonly botId?: string
  services(previous: ConnectionRecord | undefined): readonly string[]
  keep?(connectionId: string): Promise<void>
}

export type CompleteSignIn = (completion: SignInCompletion) => Promise<ConnectionRecord>

const nameOf = (account: ConnectionAccount) => account.email ?? account.subject

const describe = (account: ConnectionAccount) =>
  account.email === undefined ? account.subject : `${account.email} (${account.subject})`

export function createSignInCompletion(deps: SignInCompletionDeps): CompleteSignIn {
  return async (completion) => {
    const { account } = completion
    const pinned =
      completion.connectionId === undefined ? undefined : deps.store.get(completion.connectionId)
    if (completion.connectionId !== undefined) {
      if (pinned === undefined) throw new Error("the connection was removed meanwhile")
      if (pinned.account.subject !== account.subject) {
        throw new Error(
          `you signed in as ${describe(account)}, but this connection is ${describe(pinned.account)}`,
        )
      }
    }
    const previous = pinned ?? deps.store.byAccount(completion.provider, account.subject)
    const id = previous?.id ?? deps.newConnectionId()
    const now = deps.now()
    await completion.keep?.(id)
    const record: ConnectionRecord = {
      id,
      provider: completion.provider,
      services: [...completion.services(previous)],
      label: completion.label ?? previous?.label ?? nameOf(account),
      account,
      authority: completion.authority,
      status: "active",
      createdAt: previous?.createdAt ?? now,
      authorizedAt: now,
    }
    if (previous === undefined) await deps.senders.start(id)
    await deps.store.put(record)
    for (const removal of deps.store.removals()) {
      if (removal.provider === record.provider && removal.subject === account.subject) {
        await deps.store.dropRemoval(removal.connectionId)
      }
    }
    if (completion.botId !== undefined && deps.exists(completion.botId)) {
      await deps.store.assign(completion.botId, id, true)
    }
    return record
  }
}
