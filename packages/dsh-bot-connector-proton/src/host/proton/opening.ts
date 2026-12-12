import type { ManagedAccount, ManagedOpening, ManagedRemoval } from "@loutres/dsh-bot-core"
import type { MailAccount, MailServer } from "@loutres/dsh-bot-mail/imap"
import type { BridgeCalls, BridgeTls } from "../bridge/api"
import { accountStateOf, type ProtonAccounts } from "./accounts"
import { NOT_READY } from "./signin"

export const BRIDGE_HOST = "127.0.0.1"
export const SYNCING = "Proton Mail Bridge is still syncing this account. Try again in a minute."
export const MISSING = "Proton Mail Bridge no longer has this account"

export interface OpeningDeps {
  calls(): BridgeCalls | undefined
  certificate(): string | undefined
  readonly accounts: ProtonAccounts
}

export function bridgeUserOf(account: ManagedAccount): string {
  const { reference } = account
  if (typeof reference === "object" && reference !== null && !Array.isArray(reference)) {
    const id = (reference as { readonly bridgeUserId?: unknown }).bridgeUserId
    if (typeof id === "string" && id !== "") return id
  }
  return account.subject
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function openAccount(
  deps: OpeningDeps,
  account: ManagedAccount,
): Promise<ManagedOpening<MailAccount>> {
  const bridge = deps.calls()
  const certificate = deps.certificate()
  if (bridge === undefined || certificate === undefined) return { ok: false, reason: NOT_READY }
  const userId = bridgeUserOf(account)
  try {
    const user = await bridge.user(userId)
    if (user === undefined) return { ok: false, reason: MISSING }
    const state = accountStateOf(user)
    if (state.kind === "signed-out" || state.kind === "failing")
      return { ok: false, reason: state.reason }
    if (deps.accounts.syncing(userId)) return { ok: false, reason: SYNCING }
    const [primary] = user.addresses
    if (primary === undefined) return { ok: false, reason: "this Proton account has no address" }
    const settings = await bridge.mailServerSettings()
    const server = (port: number, tls: BridgeTls): MailServer => ({
      host: BRIDGE_HOST,
      port,
      tls,
      certificate,
    })
    return {
      ok: true,
      access: {
        mailbox: {
          imap: server(settings.imapPort, settings.imapTls),
          smtp: server(settings.smtpPort, settings.smtpTls),
          username: primary,
          password: user.password,
        },
        addresses: user.addresses,
      },
      release: async () => {},
    }
  } catch (error) {
    return { ok: false, reason: messageOf(error) }
  }
}

export async function removeAccount(
  deps: Pick<OpeningDeps, "calls" | "accounts">,
  account: ManagedAccount,
): Promise<ManagedRemoval> {
  const bridge = deps.calls()
  if (bridge === undefined) return { removed: false, reason: NOT_READY }
  const userId = bridgeUserOf(account)
  try {
    const user = await bridge.user(userId)
    if (user !== undefined) {
      if (user.state !== "signed-out") await bridge.logout(userId)
      await bridge.removeUser(userId)
    }
    deps.accounts.drop(userId)
    return { removed: true }
  } catch (error) {
    return { removed: false, reason: messageOf(error) }
  }
}
