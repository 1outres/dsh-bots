import type { ManagedAccountState, ManagedAccountStates } from "@loutres/dsh-bot-core"
import type { BridgeUser, BridgeUserState } from "../bridge/api"

export interface BridgeAccount {
  readonly id: string
  readonly username: string
  readonly state: BridgeUserState
  readonly addresses: readonly string[]
}

export interface ProtonAccounts extends ManagedAccountStates {
  replace(users: readonly BridgeUser[]): void
  put(user: BridgeUser): void
  drop(id: string): void
  states(): ReadonlyMap<string, BridgeUserState>
  syncing(id: string): boolean
  setSyncing(id: string, syncing: boolean): void
  forgetSyncing(): void
  markBad(id: string, message: string): void
  forgetTrouble(): void
}

export const SIGNED_OUT_REASON =
  "Proton signed this account out of Proton Mail Bridge, for example after a password change"
export const LOCKED_REASON = "Proton Mail Bridge has locked this account"

export const badEventReason = (message: string) =>
  `Proton Mail Bridge could not follow the changes of this account: ${message}`

export function accountStateOf(
  account: BridgeAccount | undefined,
  trouble?: string,
): ManagedAccountState {
  if (account === undefined) return { kind: "missing" }
  if (trouble !== undefined && account.state === "connected")
    return { kind: "failing", reason: trouble }
  switch (account.state) {
    case "connected":
      return { kind: "active" }
    case "signed-out":
      return { kind: "signed-out", reason: SIGNED_OUT_REASON }
    case "locked":
      return { kind: "failing", reason: LOCKED_REASON }
  }
}

const accountOf = (user: BridgeUser): BridgeAccount => ({
  id: user.id,
  username: user.username,
  state: user.state,
  addresses: [...user.addresses],
})

export function createProtonAccounts(): ProtonAccounts {
  let accounts = new Map<string, BridgeAccount>()
  const syncing = new Set<string>()
  const troubles = new Map<string, string>()
  const stateOf = (id: string, account = accounts.get(id)) =>
    accountStateOf(account, troubles.get(id))
  const listeners = new Set<(subject: string) => void>()
  const tell = (subjects: Iterable<string>) => {
    for (const subject of subjects) for (const listener of [...listeners]) listener(subject)
  }
  const changed = (
    id: string,
    before: BridgeAccount | undefined,
    after: BridgeAccount | undefined,
  ) => JSON.stringify(stateOf(id, before)) !== JSON.stringify(stateOf(id, after))
  return {
    read: (subject) => stateOf(subject),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    replace(users) {
      const next = new Map(users.map((user) => [user.id, accountOf(user)]))
      const subjects = new Set([...accounts.keys(), ...next.keys()])
      const moved = [...subjects].filter((id) => changed(id, accounts.get(id), next.get(id)))
      accounts = next
      for (const id of [...syncing]) if (!next.has(id)) syncing.delete(id)
      tell(moved)
    },
    put(user) {
      const before = accounts.get(user.id)
      accounts.set(user.id, accountOf(user))
      if (changed(user.id, before, accounts.get(user.id))) tell([user.id])
    },
    drop(id) {
      const before = accounts.get(id)
      accounts.delete(id)
      syncing.delete(id)
      troubles.delete(id)
      if (before !== undefined) tell([id])
    },
    states: () => new Map([...accounts].map(([id, account]) => [id, account.state])),
    syncing: (id) => syncing.has(id),
    setSyncing(id, on) {
      if (on) syncing.add(id)
      else syncing.delete(id)
    },
    forgetSyncing: () => syncing.clear(),
    markBad(id, message) {
      const before = stateOf(id)
      troubles.set(id, badEventReason(message))
      if (JSON.stringify(before) !== JSON.stringify(stateOf(id))) tell([id])
    },
    forgetTrouble() {
      const marked = [...troubles.keys()]
      troubles.clear()
      tell(marked)
    },
  }
}
