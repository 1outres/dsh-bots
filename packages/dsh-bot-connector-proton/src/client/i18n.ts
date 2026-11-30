const EN = {
  language: "en",
  "signin.title": "Sign in to your Proton account",
  "signin.submit": "Sign in",
  "verify.title": "Human check",
  "verify.lead": "Solve it, then press Continue.",
  "verify.open": "Open the check",
  "verify.continue": "Continue",
  "code.title": "Two-step code",
  "code.submit": "Verify",
  "mailbox.title": "Mailbox password",
  "mailbox.submit": "Unlock",
  "field.email": "Email",
  "field.password": "Password",
  "field.code": "Code",
  "field.mailbox": "Mailbox password",
  working: "Checking…",
  loading: "Loading…",
  cancel: "Cancel",
  unknown: "This step of the sign-in is not known: {step}",
  "submit.failed": "Could not send this step: {reason}",
  "brand.name": "Proton Mail",
}

export type MessageKey = keyof typeof EN

const JA: { readonly [Key in MessageKey]: string } = {
  language: "ja",
  "signin.title": "Proton アカウントにサインイン",
  "signin.submit": "サインイン",
  "verify.title": "人間確認",
  "verify.lead": "Proton の確認ページを開いて解いてから、「続ける」を押してください。",
  "verify.open": "確認ページを開く",
  "verify.continue": "続ける",
  "code.title": "2 段階認証のコード",
  "code.submit": "確認",
  "mailbox.title": "メールボックスのパスワード",
  "mailbox.submit": "解除",
  "field.email": "メールアドレス",
  "field.password": "パスワード",
  "field.code": "コード",
  "field.mailbox": "メールボックスのパスワード",
  working: "確認しています…",
  loading: "読み込んでいます…",
  cancel: "キャンセル",
  unknown: "サインインのこのステップは表示できません: {step}",
  "submit.failed": "このステップを送れませんでした: {reason}",
  "brand.name": "Proton Mail",
}

export const en: Readonly<Record<string, string>> = EN
export const ja: Readonly<Record<string, string>> = JA
