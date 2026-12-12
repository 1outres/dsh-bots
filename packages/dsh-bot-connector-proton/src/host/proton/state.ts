import type {
  ManagedAccount,
  ManagedOpening,
  ManagedRemoval,
  ManagedSignIn,
} from "@loutres/dsh-bot-core"
import type { MailAccount } from "@loutres/dsh-bot-mail/imap"
import type { BridgeCalls, BridgeConnection, BridgeEvent } from "../bridge/api"
import { createProtonAccounts, type ProtonAccounts } from "./accounts"
import { exportCertificate } from "./certificate"
import { createLoginEvents } from "./logins"
import { openAccount, removeAccount } from "./opening"
import { createProtonSignIn, type PendingUndo, undoSignIn } from "./signin"

export interface ProtonStateDeps {
  calls(): BridgeCalls | undefined
  readonly certificates: string
  newId(): string
  later(work: () => void, ms: number): () => void
  readonly answerMs: number
  readonly usersMs: number
  warn(message: string): void
}

export interface ProtonState {
  readonly accounts: ProtonAccounts
  readonly signIn: ManagedSignIn
  open(account: ManagedAccount, signal: AbortSignal): Promise<ManagedOpening<MailAccount>>
  remove(account: ManagedAccount, signal: AbortSignal): Promise<ManagedRemoval>
  event(event: BridgeEvent): void
  connecting(): void
  connected(connection: BridgeConnection): Promise<void>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createProtonState(deps: ProtonStateDeps): ProtonState {
  const accounts = createProtonAccounts()
  const logins = createLoginEvents({ later: deps.later, answerMs: deps.answerMs })
  let certificate: string | undefined
  const undos: PendingUndo[] = []
  let usersLoaded = false
  let onUsersLoaded: (() => void) | undefined
  const waitForUsers = () =>
    new Promise<void>((resolve, reject) => {
      if (usersLoaded) {
        resolve()
        return
      }
      const cancel = deps.later(() => {
        onUsersLoaded = undefined
        reject(new Error("Proton Mail Bridge did not finish loading its accounts in time"))
      }, deps.usersMs)
      onUsersLoaded = () => {
        cancel()
        onUsersLoaded = undefined
        resolve()
      }
    })
  const refresh = async (work: (bridge: BridgeCalls) => Promise<void>) => {
    const bridge = deps.calls()
    if (bridge === undefined) return
    await work(bridge).catch((error: unknown) => {
      deps.warn(`bot-connector-proton: could not read the accounts of Bridge: ${messageOf(error)}`)
    })
  }
  return {
    accounts,
    signIn: createProtonSignIn({
      calls: deps.calls,
      accounts,
      logins,
      undoLater: (undo) => void undos.push(undo),
      warn: deps.warn,
    }),
    open: (account) =>
      openAccount({ calls: deps.calls, certificate: () => certificate, accounts }, account),
    remove: (account) => removeAccount({ calls: deps.calls, accounts }, account),
    event(event) {
      switch (event.kind) {
        case "login":
          if (event.login.kind === "finished") accounts.setSyncing(event.login.userId, true)
          logins.push(event.login)
          return
        case "user-changed":
          void refresh(async (bridge) => {
            const user = await bridge.user(event.userId)
            if (user === undefined) accounts.drop(event.userId)
            else accounts.put(user)
          })
          return
        case "user-disconnected":
          void refresh(async (bridge) => accounts.replace(await bridge.users()))
          return
        case "sync-started":
          accounts.setSyncing(event.userId, true)
          return
        case "sync-finished":
          accounts.setSyncing(event.userId, false)
          return
        case "users-loaded":
          usersLoaded = true
          onUsersLoaded?.()
          return
        case "user-bad-event":
          accounts.markBad(event.userId, event.message)
          return
        default:
          return
      }
    },
    connecting() {
      accounts.forgetSyncing()
      accounts.forgetTrouble()
      usersLoaded = false
      onUsersLoaded = undefined
    },
    async connected(connection) {
      await waitForUsers()
      for (const undo of undos.splice(0)) {
        await undoSignIn(connection, undo).catch((error: unknown) => {
          deps.warn(`bot-connector-proton: could not undo a sign-in in Bridge: ${messageOf(error)}`)
          undos.push(undo)
        })
      }
      accounts.replace(await connection.users())
      certificate = await exportCertificate(connection, deps.certificates, deps.newId())
    },
  }
}
