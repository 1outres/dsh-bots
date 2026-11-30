export interface FakeFolderSpec {
  readonly path: string
  readonly attributes: readonly string[]
}

export const BRIDGE_FOLDERS: readonly FakeFolderSpec[]
export const TEST_CERTIFICATE: string
export const TEST_KEY: string
export const OTHER_CERTIFICATE: string
export const OTHER_KEY: string

export interface FakeUser {
  readonly username: string
  readonly password: string
  readonly addresses: readonly string[]
}

export interface FakeStoredMessage {
  readonly uid: number
  readonly flags: readonly string[]
  readonly raw: string
  readonly internalDate: Date
  readonly key: number
}

export interface FakeSubmission {
  readonly username: string
  readonly from: string
  readonly recipients: readonly string[]
  readonly raw: string
}

export interface FakeDelivery {
  readonly folder: string
  readonly uidValidity: number
  readonly uid: number
}

export interface FakeDeliverOptions {
  readonly folder?: string
  readonly flags?: readonly string[]
  readonly internalDate?: Date
}

export interface FakeExternalOptions extends FakeDeliverOptions {
  readonly dmarc?: "pass" | "fail" | "none"
}

export type FakeMode = "plain" | "proton"
export type FakeTls = "starttls" | "implicit" | "none"

export interface FakeMailStore {
  readonly proton: boolean
  readonly allMail: string
  readonly submissions: readonly FakeSubmission[]
  addUser(user: FakeUser): void
  deliver(username: string, raw: string | Uint8Array, options?: FakeDeliverOptions): FakeDelivery
  deliverExternal(
    username: string,
    raw: string | Uint8Array,
    options?: FakeExternalOptions,
  ): FakeDelivery
  deliverInternal(
    username: string,
    raw: string | Uint8Array,
    options?: FakeDeliverOptions,
  ): FakeDelivery
  resetUidValidity(username: string, folder: string): number
  rewrite(username: string, folder: string, uid: number, raw: string | Uint8Array): void
  destroyMessage(username: string, folder: string, uid: number): void
  onSubmission(listener: (submission: FakeSubmission) => void): void
  list(username: string, folder: string): readonly FakeStoredMessage[]
  status(
    username: string,
    folder: string,
  ): { readonly uidValidity: number; readonly uidNext: number }
}

export interface FakeMailStoreOptions {
  readonly mode?: FakeMode
  readonly folders?: readonly FakeFolderSpec[]
  readonly starred?: string
  readonly exclusive?: readonly string[]
  readonly exclusivePrefix?: string
  readonly destroying?: readonly string[]
  readonly allMail?: string
  readonly creatable?: readonly string[]
  readonly flat?: readonly string[]
}

export function createMailStore(options?: FakeMailStoreOptions): FakeMailStore

export interface FakeMail {
  readonly store: FakeMailStore
  readonly certificate: string
  readonly ports: { imap: number; smtp: number }
  readonly clientIds: readonly Readonly<Record<string, string>>[]
  readonly commands: readonly {
    readonly user?: string
    readonly command: string
    readonly folder?: string
  }[]
  readonly submissions: readonly FakeSubmission[]
  listen(host?: string): Promise<{ imap: number; smtp: number }>
  deliver(username: string, raw: string | Uint8Array, options?: FakeDeliverOptions): FakeDelivery
  deliverExternal(
    username: string,
    raw: string | Uint8Array,
    options?: FakeExternalOptions,
  ): FakeDelivery
  deliverInternal(
    username: string,
    raw: string | Uint8Array,
    options?: FakeDeliverOptions,
  ): FakeDelivery
  resetUidValidity(username: string, folder: string): number
  refuse(command: string, text: string): void
  allow(command: string): void
  onSubmission(listener: (submission: FakeSubmission) => void): void
  close(): Promise<void>
}

export function createFakeMail(options?: {
  readonly users?: readonly FakeUser[]
  readonly store?: FakeMailStore
  readonly storeOptions?: FakeMailStoreOptions
  readonly mode?: FakeMode
  readonly tls?: FakeTls
  readonly withoutCapabilities?: readonly string[]
  readonly certificate?: string
  readonly key?: string
  readonly savesSent?: string | false
}): FakeMail

export interface FakeServer {
  listen(port?: number, host?: string): Promise<number>
  close(): Promise<void>
}

export function createFakeImap(options: {
  readonly store: FakeMailStore
  readonly certificate: string
  readonly key: string
  readonly tls?: FakeTls
  readonly withoutCapabilities?: readonly string[]
}): FakeServer & {
  readonly clientIds: readonly Readonly<Record<string, string>>[]
  readonly commands: readonly { readonly user?: string; readonly command: string }[]
  refuse(command: string, text: string): void
  allow(command: string): void
}

export function createFakeSmtp(options: {
  readonly store: FakeMailStore
  readonly certificate: string
  readonly key: string
  readonly tls?: FakeTls
  readonly savesSent?: string | false
}): FakeServer
