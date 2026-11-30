import type { ConnectorText, ManagedSignInStep } from "@1outres/dsh-bot-core"
import { SIGN_IN_STEPS } from "../../shared/proton"
import type { BridgeLoginEvent } from "../bridge/api"

export const signinStep = (username?: string): ManagedSignInStep => ({
  kind: "form",
  id: SIGN_IN_STEPS.signin,
  fields: [
    {
      key: "username",
      kind: "email",
      required: true,
      ...(username === undefined ? {} : { value: username }),
    },
    { key: "password", kind: "secret", required: true },
  ],
})

export const CODE_STEP: ManagedSignInStep = {
  kind: "form",
  id: SIGN_IN_STEPS.code,
  fields: [{ key: "code", kind: "code", required: true }],
}

export const MAILBOX_STEP: ManagedSignInStep = {
  kind: "form",
  id: SIGN_IN_STEPS.mailbox,
  fields: [{ key: "password", kind: "secret", required: true }],
}

export const verifyStep = (url: string): ManagedSignInStep => ({
  kind: "open-url",
  id: SIGN_IN_STEPS.verify,
  url,
})

export const TEXTS = {
  wrongPassword: {
    en: "The email or the password is not right.",
    ja: "メールアドレスかパスワードが違います。",
  },
  wrongCode: {
    en: "The code is not right. Try the new code.",
    ja: "コードが違います。新しいコードを入力してください。",
  },
  wrongMailbox: {
    en: "The mailbox password is not right.",
    ja: "メールボックスのパスワードが違います。",
  },
  humanCheck: {
    en: "The human check did not pass. Sign in again.",
    ja: "人間確認が通りませんでした。もう一度サインインしてください。",
  },
  noConnection: {
    en: "Proton Mail Bridge could not reach Proton. Try again.",
    ja: "Proton Mail Bridge が Proton に接続できませんでした。もう一度試してください。",
  },
  freePlan: {
    en: "Proton Mail Bridge needs a paid Proton plan. This account is on the free plan.",
    ja: "Bridge は Proton の有料プランが必要です。このアカウントは無料プランです。",
  },
  securityKey: {
    en: "This account signs in only with a security key, which Bridge cannot use here. Turn on an authenticator app (TOTP) for it in Proton.",
    ja: "セキュリティキーだけでサインインするアカウントは使えません。Proton の設定で認証アプリ（TOTP）を有効にしてください。",
  },
  aborted: {
    en: "Proton stopped the sign-in. Start it again.",
    ja: "Proton がサインインを止めました。最初からやり直してください。",
  },
  otherSignIn: {
    en: "Proton Mail Bridge finished the sign-in of another account. Start again.",
    ja: "Proton Mail Bridge が別のアカウントのサインインを終えました。最初からやり直してください。",
  },
  unknownError: {
    en: "Proton Mail Bridge stopped the sign-in with an error it did not name.",
    ja: "Proton Mail Bridge が名前のないエラーでサインインを止めました。",
  },
  otherAccount: {
    en: "You signed in to another Proton account. Sign in again with the account of this connection.",
    ja: "別の Proton アカウントでサインインしました。このつながりのアカウントでサインインし直してください。",
  },
  noEmail: {
    en: "Enter the email and the password of the Proton account.",
    ja: "Proton アカウントのメールアドレスとパスワードを入力してください。",
  },
  noUser: {
    en: "Proton Mail Bridge did not add the account.",
    ja: "Proton Mail Bridge がアカウントを追加しませんでした。",
  },
  badLink: {
    en: "Proton gave a human check link that is not https.",
    ja: "Proton の人間確認のリンクが https ではありません。",
  },
} satisfies Readonly<Record<string, ConnectorText>>

export type LoginOutcome =
  | { readonly kind: "step"; readonly step: ManagedSignInStep; readonly problem?: ConnectorText }
  | { readonly kind: "failed"; readonly reason: ConnectorText; readonly note?: string }
  | { readonly kind: "signed-in"; readonly userId: string }

const isHttps = (url: string) => {
  try {
    return new URL(url).protocol === "https:"
  } catch {
    return false
  }
}

export function outcomeOf(event: BridgeLoginEvent, username: string): LoginOutcome {
  switch (event.kind) {
    case "hv-requested":
      return isHttps(event.url)
        ? { kind: "step", step: verifyStep(event.url) }
        : { kind: "failed", reason: TEXTS.badLink }
    case "tfa-requested":
    case "tfa-or-fido-requested":
      return { kind: "step", step: CODE_STEP }
    case "two-passwords-requested":
      return { kind: "step", step: MAILBOX_STEP }
    case "fido-requested":
      return { kind: "failed", reason: TEXTS.securityKey }
    case "finished":
      return { kind: "signed-in", userId: event.userId }
    case "already-logged-in":
      return { kind: "signed-in", userId: event.userId }
    case "error":
      switch (event.error) {
        case "username-password":
          return { kind: "step", step: signinStep(username), problem: TEXTS.wrongPassword }
        case "hv":
          return { kind: "step", step: signinStep(username), problem: TEXTS.humanCheck }
        case "connection":
          return { kind: "step", step: signinStep(username), problem: TEXTS.noConnection }
        case "tfa":
          return { kind: "step", step: CODE_STEP, problem: TEXTS.wrongCode }
        case "two-passwords":
          return { kind: "step", step: MAILBOX_STEP, problem: TEXTS.wrongMailbox }
        case "free-user":
          return { kind: "failed", reason: TEXTS.freePlan }
        case "fido":
          return { kind: "failed", reason: TEXTS.securityKey }
        case "tfa-abort":
        case "two-passwords-abort":
          return { kind: "failed", reason: TEXTS.aborted }
        case "unknown":
          return {
            kind: "failed",
            reason: TEXTS.unknownError,
            note: `Bridge stopped a sign-in with the error ${event.message}`,
          }
      }
  }
}
