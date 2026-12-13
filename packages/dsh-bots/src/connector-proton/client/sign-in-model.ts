import type { ConnectionAttemptDetail, ConnectorText } from "@loutres/dsh-bot-core"
import { SIGN_IN_STEPS } from "../shared/proton"
import type { MessageKey } from "./i18n"

export interface ViewField {
  readonly key: string
  readonly label: MessageKey
  readonly input: "email" | "password" | "one-time-code"
  readonly autoComplete: string
  readonly value?: string
}

export type SignInView =
  | { readonly kind: "loading" }
  | { readonly kind: "ended" }
  | {
      readonly kind: "form"
      readonly stepId: string
      readonly title: MessageKey
      readonly action: MessageKey
      readonly fields: readonly ViewField[]
      readonly problem?: ConnectorText
      readonly busy: boolean
    }
  | {
      readonly kind: "verify"
      readonly url: string
      readonly problem?: ConnectorText
      readonly busy: boolean
    }
  | { readonly kind: "unknown"; readonly stepId: string }

interface FormLook {
  readonly title: MessageKey
  readonly action: MessageKey
  readonly fields: Readonly<Record<string, Omit<ViewField, "key" | "value">>>
}

const FORMS: Readonly<Record<string, FormLook>> = {
  [SIGN_IN_STEPS.signin]: {
    title: "signin.title",
    action: "signin.submit",
    fields: {
      username: { label: "field.email", input: "email", autoComplete: "username" },
      password: { label: "field.password", input: "password", autoComplete: "current-password" },
    },
  },
  [SIGN_IN_STEPS.code]: {
    title: "code.title",
    action: "code.submit",
    fields: {
      code: { label: "field.code", input: "one-time-code", autoComplete: "one-time-code" },
    },
  },
  [SIGN_IN_STEPS.mailbox]: {
    title: "mailbox.title",
    action: "mailbox.submit",
    fields: {
      password: { label: "field.mailbox", input: "password", autoComplete: "off" },
    },
  },
}

export function signInView(detail: ConnectionAttemptDetail | undefined): SignInView {
  if (detail === undefined) return { kind: "loading" }
  if (!detail.live) return { kind: "ended" }
  const { step } = detail
  const busy = detail.attempt.state.kind === "submitting"
  const problem = detail.problem === undefined ? {} : { problem: detail.problem }
  if (step.kind === "open-url") {
    if (step.id !== SIGN_IN_STEPS.verify) return { kind: "unknown", stepId: step.id }
    return { kind: "verify", url: step.url, ...problem, busy }
  }
  const look = FORMS[step.id]
  if (look === undefined) return { kind: "unknown", stepId: step.id }
  const fields: ViewField[] = []
  for (const field of step.fields) {
    const shown = look.fields[field.key]
    if (shown === undefined) return { kind: "unknown", stepId: step.id }
    const value = "value" in field && field.value !== undefined ? { value: field.value } : {}
    fields.push({ key: field.key, ...shown, ...value })
  }
  return {
    kind: "form",
    stepId: step.id,
    title: look.title,
    action: look.action,
    fields,
    ...problem,
    busy,
  }
}

export function draftOf(view: SignInView): Record<string, string> {
  if (view.kind !== "form") return {}
  return Object.fromEntries(view.fields.map((field) => [field.key, field.value ?? ""]))
}

export function answerOf(
  view: SignInView,
  draft: Readonly<Record<string, string>>,
): Record<string, string> {
  if (view.kind !== "form") return {}
  return Object.fromEntries(
    view.fields.map((field) => {
      const value = draft[field.key] ?? ""
      return [field.key, field.input === "password" ? value : value.trim()]
    }),
  )
}

export function sentDraft(
  view: SignInView,
  draft: Readonly<Record<string, string>>,
): Record<string, string> {
  if (view.kind !== "form") return {}
  return Object.fromEntries(
    view.fields.map((field) => [
      field.key,
      field.input === "email" ? (draft[field.key] ?? "") : "",
    ]),
  )
}

export function textIn(language: string, text: ConnectorText): string {
  return language === "ja" && text.ja !== undefined ? text.ja : text.en
}
