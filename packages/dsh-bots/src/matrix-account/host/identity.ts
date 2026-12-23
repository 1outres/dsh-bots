import {
  type AccountRecords,
  forgetBotRecords,
  HomeserverRefusal,
  type MatrixIdentity,
  type MatrixTables,
  serverNameOf,
} from "../../matrix"
import type { AccountSeats } from "./seats"
import { type AccountLogin, type AccountSessions, LOGIN_REFUSED } from "./sessions"

export interface AccountIdentityDeps {
  readonly sessions: AccountSessions
  readonly seats: AccountSeats
  readonly records: AccountRecords
  readonly tables: MatrixTables
  readonly account: AccountLogin
  readonly botId: string
}

export const ACCOUNT_TAKEN = {
  en: "Another bot is signed in to this account. Give each bot an account of its own.",
  ja: "別のボットがこのアカウントでログインしています。ボットごとに別のアカウントを使ってください。",
}

export interface AccountIdentity extends MatrixIdentity {
  release(): void
}

export function accountIdentity(deps: AccountIdentityDeps): AccountIdentity {
  const { account, botId } = deps
  let release = () => {}
  let released = false
  return {
    channelId: "matrix-account",
    tokenRefused: LOGIN_REFUSED,
    syncs: "home-only",
    async connect(signal) {
      const api = await deps.sessions.open(account, botId, signal)
      const userId = account.user
      if (released) throw new Error("the Matrix connection is closing")
      const seat = deps.seats.claim(userId, botId)
      if (seat === undefined) throw new HomeserverRefusal(ACCOUNT_TAKEN)
      release = seat
      const known = deps.records.get(botId)
      if (known !== undefined && known.userId !== userId) await forgetBotRecords(deps.tables, botId)
      const serverName = serverNameOf(userId)
      await deps.records.activate(botId, userId, serverName)
      return { userId, serverName, api }
    },
    isBot: (userId) => deps.seats.holder(userId) !== undefined,
    release() {
      released = true
      release()
    },
  }
}
