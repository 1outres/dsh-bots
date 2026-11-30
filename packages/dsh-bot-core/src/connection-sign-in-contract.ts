import type { ComponentType, ReactNode } from "react"
import type { ConnectionAttemptDetail, ConnectionProviderView } from "./shared/connections"

export type ConnectionSignInSlot = "bot-core.connection.sign-in"

export type ConnectionSignInStart =
  | { readonly services: readonly string[]; readonly label?: string }
  | { readonly connectionId: string; readonly label?: string }

export type SignInRowMeta =
  | { readonly meta?: undefined; readonly metaTone?: undefined }
  | { readonly meta: ReactNode; readonly metaTone?: "danger" | "warning" }

export type SignInRowProps = {
  readonly label: ReactNode
  readonly leading?: ReactNode
  readonly trailing?: ReactNode
} & SignInRowMeta

export type SignInBlockRowProps = SignInRowProps & {
  readonly children: ReactNode
}

export interface SignInLinkRowProps {
  readonly label: ReactNode
  readonly meta?: ReactNode
  readonly leading?: ReactNode
  readonly href: string
}

export interface SignInButtonProps {
  readonly variant: "primary" | "secondary" | "row"
  readonly type?: "button" | "submit"
  readonly form?: string
  readonly disabled?: boolean
  onClick?(): void
  readonly children: ReactNode
}

export interface SignInInputProps {
  readonly value: string
  onChange(value: string): void
  readonly label: string
  readonly type: "text" | "email" | "password"
  readonly autoComplete: string
  readonly inputMode?: "numeric"
  readonly name?: string
  readonly disabled?: boolean
  readonly autoFocus?: boolean
}

export interface ConnectionSignInUi {
  readonly Row: ComponentType<SignInRowProps>
  readonly BlockRow: ComponentType<SignInBlockRowProps>
  readonly LinkRow: ComponentType<SignInLinkRowProps>
  readonly Button: ComponentType<SignInButtonProps>
  readonly Input: ComponentType<SignInInputProps>
}

export interface ConnectionSignInProps {
  readonly provider: ConnectionProviderView
  readonly attempt: ConnectionAttemptDetail | undefined
  begin(request: ConnectionSignInStart): Promise<void>
  submit(stepId: string, values: Readonly<Record<string, string>>): Promise<void>
  cancel(): Promise<void>
  readonly ui: ConnectionSignInUi
}
