export const PROTON_PROVIDER = "proton"
export const PROTON_CONNECTOR = "protonmail"
export const PROTON_NAME = "Proton Mail"

export const SIGN_IN_STEPS = {
  signin: "signin",
  verify: "verify",
  code: "code",
  mailbox: "mailbox",
} as const

export type ProtonSignInStepId = (typeof SIGN_IN_STEPS)[keyof typeof SIGN_IN_STEPS]
