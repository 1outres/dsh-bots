import { createHash } from "node:crypto"
import {
  HomeserverRefusal,
  type MatrixAccessTokens,
  type MatrixApi,
  type MatrixSignIn,
  type OpenMatrixApi,
  serverNameOf,
} from "../../matrix"
import type { MatrixAccountSettings } from "./fields"

export type AccountLogin = Pick<
  MatrixAccountSettings,
  "user" | "password" | "accessToken" | "homeserver"
>

export interface AccountSessionsDeps {
  readonly open: OpenMatrixApi
  readonly signIn: MatrixSignIn
  readonly signal: AbortSignal
}

export interface AccountSessions {
  open(account: AccountLogin, botId: string | undefined, signal: AbortSignal): Promise<MatrixApi>
}

export const LOGIN_REFUSED = {
  en: "The homeserver refused the login. Check the account, and its password or access token.",
  ja: "homeserver がログインを受け付けませんでした。アカウントと、パスワードかアクセストークンを確かめてください。",
}

const DEVICE_NAME = "dsh-bots"

const deviceIdOf = (botId: string | undefined) => `DSHBOTS_${botId ?? "SETUP"}`

function until<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

export function createAccountSessions(deps: AccountSessionsDeps): AccountSessions {
  const logins = new Map<string, Promise<string>>()

  const homeserverOf = async (account: AccountLogin, signal: AbortSignal) => {
    if (account.homeserver !== "") return account.homeserver
    const host = serverNameOf(account.user).replace(/:\d+$/, "")
    const found = await deps.signIn.discover(host, signal)
    if (found !== undefined) return found
    throw new HomeserverRefusal({
      en: `The homeserver of ${host} could not be looked up (no https://${host}/.well-known/matrix/client). Enter the homeserver URL.`,
      ja: `${host} の homeserver を調べられませんでした（https://${host}/.well-known/matrix/client がありません）。homeserver の URL を入れてください。`,
    })
  }

  const passwordTokens = (
    homeserver: string,
    { user, password }: AccountLogin,
    deviceId: string,
  ): MatrixAccessTokens => {
    const key = createHash("sha256")
      .update(JSON.stringify([homeserver, user, deviceId, password]))
      .digest("hex")
    const login = () => {
      const known = logins.get(key)
      if (known !== undefined) return known
      const started = deps.signIn
        .login(
          { homeserver, userId: user, password, deviceId, deviceName: DEVICE_NAME },
          deps.signal,
        )
        .then((answer) => answer.token)
      logins.set(key, started)
      started.catch(() => {
        if (logins.get(key) === started) logins.delete(key)
      })
      return started
    }
    return {
      current: (signal) => until(login(), signal),
      async renew(refused) {
        const known = logins.get(key)
        if (known !== undefined && (await known.catch(() => undefined)) === refused) {
          if (logins.get(key) === known) logins.delete(key)
        }
        return true
      },
    }
  }

  return {
    async open(account, botId, signal) {
      if (account.password === "" && account.accessToken === "") {
        throw new HomeserverRefusal({
          en: "Enter the account's password or an access token.",
          ja: "アカウントのパスワードかアクセストークンを入れてください。",
        })
      }
      const homeserver = await homeserverOf(account, signal)
      const api = deps.open(
        homeserver,
        account.accessToken === ""
          ? passwordTokens(homeserver, account, deviceIdOf(botId))
          : account.accessToken,
        account.user,
      )
      const userId = await api.whoami(signal)
      if (userId !== account.user) {
        throw new HomeserverRefusal({
          en: `This login belongs to ${userId}, not ${account.user}.`,
          ja: `このログインは ${account.user} ではなく ${userId} のものです。`,
        })
      }
      return api
    },
  }
}
