export interface FakeAccount {
  readonly id: string
  readonly username: string
  readonly password: string
  readonly addresses: readonly string[]
  readonly hv?: boolean
  readonly hvFails?: boolean
  readonly totp?: string
  readonly mailboxPassword?: string
  readonly free?: boolean
  readonly fidoOnly?: boolean
  readonly holdSync?: boolean
  readonly tfaOrFido?: boolean
  readonly hvAgain?: boolean
  readonly hvUrl?: string
  readonly silent?: boolean
  readonly connectionError?: boolean
  readonly tfaAbort?: boolean
}

export interface FakeBridgeState {
  readonly generation: number
  readonly settings: {
    readonly autoUpdate: boolean
    readonly autostart: boolean
    readonly telemetryDisabled: boolean
  }
  readonly users: readonly { readonly id: string; readonly state: string }[]
  readonly calls: readonly string[]
  readonly submissions: readonly { readonly from: string; readonly recipients: readonly string[] }[]
  readonly streaming: boolean
}

export interface FakeBridgeAdmin {
  holdLoad(): void
  finishLoad(): void
  portError(server: "imap" | "smtp"): void
  forceUpdate(version: string): void
  badEvent(userId: string, message: string): void
  autostartFile(): boolean
  addAccount(account: FakeAccount): void
  signOut(userId: string): void
  startSync(userId: string): void
  finishSync(userId: string): void
  deliverExternal(
    address: string,
    raw: string,
    options?: { readonly dmarc?: "pass" | "fail" | "none" },
  ): unknown
  deliverInternal(address: string, raw: string): unknown
  noKeychain(): void
  setKeychain(name: string): void
  setSetting(name: "autoUpdate" | "autostart" | "telemetryDisabled", value: boolean): void
  state(): FakeBridgeState
}

export interface FakeBridge {
  readonly admin: FakeBridgeAdmin
  readonly certificate: string
  readonly token: string
  readonly socketPath: string
  readonly serverConfigPath: string
  readonly calls: readonly { readonly name: string; readonly request: unknown }[]
  readonly sent: readonly unknown[]
  onQuit(listener: () => void): void
  onRestart(listener: () => void): void
  close(): Promise<void>
}

export const PROTO_PATH: string

export function createFakeBridge(options: {
  readonly config: string
  readonly data: string
  readonly tmp: string
  readonly version: string
  readonly syncMs?: number
  readonly answerMs?: number
  readonly loadMs?: number
  readonly holdLoad?: boolean
}): Promise<FakeBridge>

export interface FakeBridgeProgramOptions {
  readonly version: string
  readonly syncMs?: number
}

export function runFakeBridge(options: FakeBridgeProgramOptions): Promise<void>

export function fakeBridgeProgram(options: FakeBridgeProgramOptions): string

export type FakeAdminCommand = keyof FakeBridgeAdmin | "restart" | "crash" | "pid"

export function adminCall(
  adminFile: string,
  command: FakeAdminCommand,
  ...args: unknown[]
): Promise<unknown>
