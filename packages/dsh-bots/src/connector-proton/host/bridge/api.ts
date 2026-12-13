export type BridgeUserState = "signed-out" | "locked" | "connected"

export interface BridgeUser {
  readonly id: string
  readonly username: string
  readonly state: BridgeUserState
  readonly addresses: readonly string[]
  readonly password: string
}

export type BridgeTls = "starttls" | "implicit"

export interface BridgeMailSettings {
  readonly imapPort: number
  readonly smtpPort: number
  readonly imapTls: BridgeTls
  readonly smtpTls: BridgeTls
}

export type LoginErrorKind =
  | "username-password"
  | "free-user"
  | "connection"
  | "tfa"
  | "tfa-abort"
  | "two-passwords"
  | "two-passwords-abort"
  | "hv"
  | "fido"
  | "unknown"

export type BridgeLoginEvent =
  | { readonly kind: "error"; readonly error: LoginErrorKind; readonly message: string }
  | { readonly kind: "hv-requested"; readonly url: string }
  | { readonly kind: "tfa-requested" }
  | { readonly kind: "tfa-or-fido-requested" }
  | { readonly kind: "two-passwords-requested" }
  | { readonly kind: "fido-requested" }
  | { readonly kind: "finished"; readonly userId: string; readonly wasSignedOut: boolean }
  | { readonly kind: "already-logged-in"; readonly userId: string }

export type BridgeEvent =
  | { readonly kind: "login"; readonly login: BridgeLoginEvent }
  | { readonly kind: "user-changed"; readonly userId: string }
  | { readonly kind: "user-disconnected"; readonly username: string }
  | { readonly kind: "sync-started"; readonly userId: string }
  | { readonly kind: "sync-finished"; readonly userId: string }
  | { readonly kind: "no-keychain" }
  | { readonly kind: "users-loaded" }
  | { readonly kind: "port-error"; readonly server: "imap" | "smtp" }
  | { readonly kind: "update-forced"; readonly version: string }
  | { readonly kind: "user-bad-event"; readonly userId: string; readonly message: string }
  | { readonly kind: "other"; readonly name: string }

export interface BridgeLoginRequest {
  readonly username: string
  readonly password: Uint8Array
  readonly useHvDetails?: boolean
}

export interface BridgeCodeRequest {
  readonly username: string
  readonly code: Uint8Array
}

export interface BridgeCalls {
  guiReady(): Promise<void>
  version(): Promise<string>
  quit(): Promise<void>
  setAutomaticUpdate(on: boolean): Promise<void>
  automaticUpdate(): Promise<boolean>
  setAutostart(on: boolean): Promise<void>
  autostart(): Promise<boolean>
  setTelemetryDisabled(disabled: boolean): Promise<void>
  telemetryDisabled(): Promise<boolean>
  currentKeychain(): Promise<string>
  login(request: BridgeLoginRequest): Promise<void>
  login2fa(request: BridgeCodeRequest): Promise<void>
  login2Passwords(request: BridgeLoginRequest): Promise<void>
  loginAbort(username: string): Promise<void>
  users(): Promise<readonly BridgeUser[]>
  user(id: string): Promise<BridgeUser | undefined>
  logout(id: string): Promise<void>
  removeUser(id: string): Promise<void>
  mailServerSettings(): Promise<BridgeMailSettings>
  exportTlsCertificates(directory: string): Promise<void>
}

export interface BridgeConnection extends BridgeCalls {
  readonly ended: Promise<string>
  close(): Promise<void>
}

export interface BridgeServerConfig {
  readonly socketPath: string
  readonly certificate: string
  readonly token: string
}

export type BridgeCallProblem = "not-found" | "token" | "unavailable" | "other"

export class BridgeCallError extends Error {
  override readonly name = "BridgeCallError"
  constructor(
    readonly problem: BridgeCallProblem,
    message: string,
  ) {
    super(message)
  }
}
