import type {
  SecretBytes,
  VaultFieldRef,
  VaultItemRef,
  VaultItemSummary,
  VaultPasskey,
  VaultSession,
} from "@1outres/dsh-bot-core"
import { checkMasterPassword } from "./crypto/master-password"
import { passkeyValue } from "./passkey/passkey"
import { type ApiOptions, cipherOf, profileOf, syncOf } from "./server/api"
import { deviceIdentifierOf, type LoginToken, login } from "./server/auth"
import { ServerFailure } from "./server/failure"
import type { Transport } from "./server/transport"
import { type ServerEndpoints, serverHost } from "./server/urls"
import { SessionKeys } from "./session-keys"
import { isUuid, isVaultId } from "./vault/ids"
import { isUsable, organizationNames, summariesOf, summaryOf, vaultIdOf } from "./vault/items"
import { type Keyring, openKeyring } from "./vault/keyring"
import type { CipherRecord, ProfileRecord } from "./vault/read"
import { passwordValue, totpValue } from "./vault/values"

export const TOKEN_MARGIN_MS = 60_000

interface SessionToken {
  readonly accessToken: string
  readonly expiresAt: number
}

export interface BitwardenSessionOptions {
  readonly server: ServerEndpoints
  readonly clientId: string
  readonly clientSecret: Uint8Array
  readonly masterPassword: Uint8Array
  readonly transport: Transport
  secret(bytes: Uint8Array): SecretBytes
  now(): number
}

export interface BitwardenSession extends VaultSession {
  open(signal: AbortSignal): Promise<void>
  readonly keys: SessionKeys
}

const closed = () => new Error("the Bitwarden session is closed")
const notFound = () => new ServerFailure("not-found")

interface Found {
  readonly cipher: CipherRecord
  readonly profile: ProfileRecord
}

class BitwardenSessionImpl implements BitwardenSession {
  readonly keys: SessionKeys
  readonly #options: BitwardenSessionOptions
  readonly #deviceIdentifier: string
  readonly #lifetime = new AbortController()
  #closed = false
  #opened = false
  #masterPassword: Uint8Array | undefined
  #token: SessionToken | undefined
  #loginPromise: Promise<string> | undefined

  constructor(options: BitwardenSessionOptions) {
    this.#options = options
    this.keys = new SessionKeys(options.clientSecret)
    this.#masterPassword = options.masterPassword
    this.#deviceIdentifier = deviceIdentifierOf(options.clientSecret)
  }

  async open(signal: AbortSignal): Promise<void> {
    if (this.#closed) throw closed()
    if (this.#opened) throw new Error("the Bitwarden session is already open")
    const password = this.#masterPassword
    this.#masterPassword = undefined
    if (password === undefined) throw new Error("the Bitwarden session has no master password")
    try {
      const guarded = this.#guard(signal)
      const token = await this.#login(guarded)
      this.#token = { accessToken: token.accessToken, expiresAt: token.expiresAt }
      const profile = await profileOf(this.#api(), guarded)
      if (!isUuid(profile.id)) throw new ServerFailure("invalid-response")
      const masterKey = await checkMasterPassword(token.kdf, profile.email, password, token.userKey)
      if (this.#closed) {
        masterKey.fill(0)
        throw closed()
      }
      this.keys.adoptMasterKey(masterKey)
      this.#opened = true
    } catch (error) {
      this.keys.wipe()
      this.#token = undefined
      throw error
    } finally {
      password.fill(0)
    }
  }

  async identify(signal: AbortSignal): Promise<{ subject: string; label: string }> {
    this.#requireOpen()
    const profile = await profileOf(this.#api(), this.#guard(signal))
    if (!isUuid(profile.id)) throw new ServerFailure("invalid-response")
    return {
      subject: `${this.#options.server.identity}#${profile.id}`,
      label: `${profile.email} (${serverHost(this.#options.server.server)})`,
    }
  }

  async listItems(signal: AbortSignal): Promise<readonly VaultItemSummary[]> {
    this.#requireOpen()
    const sync = await syncOf(this.#api(), this.#guard(signal))
    const keyring = this.#keyring(sync.profile)
    try {
      return summariesOf(sync.ciphers, keyring, organizationNames(sync.profile))
    } finally {
      keyring.wipe()
    }
  }

  async item(ref: VaultItemRef, signal: AbortSignal): Promise<VaultItemSummary | undefined> {
    this.#requireOpen()
    const found = await this.#find(ref, signal)
    if (found === undefined) return undefined
    const keyring = this.#keyring(found.profile)
    try {
      return summaryOf(found.cipher, keyring, organizationNames(found.profile))
    } finally {
      keyring.wipe()
    }
  }

  async reveal(ref: VaultFieldRef, signal: AbortSignal): Promise<SecretBytes> {
    this.#requireOpen()
    const field = revealFieldOf(ref)
    const found = await this.#find(ref, signal)
    if (found === undefined) throw notFound()
    const keyring = this.#keyring(found.profile)
    try {
      if (!keyring.canOpen(found.cipher)) throw notFound()
      const key = keyring.itemKey(found.cipher)
      const bytes =
        field === "password"
          ? passwordValue(found.cipher, key)
          : totpValue(found.cipher, key, this.#options.now())
      return this.#options.secret(bytes)
    } finally {
      keyring.wipe()
    }
  }

  async passkey(ref: VaultFieldRef, signal: AbortSignal): Promise<VaultPasskey> {
    this.#requireOpen()
    if (ref.kind !== "passkey" || ref.fieldId !== "passkey") {
      throw new Error("this login has no such field")
    }
    const found = await this.#find(ref, signal)
    if (found === undefined) throw notFound()
    const keyring = this.#keyring(found.profile)
    try {
      if (!keyring.canOpen(found.cipher)) throw notFound()
      const value = passkeyValue(found.cipher, keyring.itemKey(found.cipher))
      return {
        rpId: value.rpId,
        credentialId: value.credentialId,
        userHandle: value.userHandle,
        signCount: value.signCount,
        privateKey: this.#options.secret(value.privateKeyDer),
      }
    } finally {
      keyring.wipe()
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    this.#opened = false
    this.#lifetime.abort()
    this.#masterPassword?.fill(0)
    this.#masterPassword = undefined
    this.#token = undefined
    this.#loginPromise = undefined
    this.keys.wipe()
  }

  #requireOpen(): void {
    if (this.#closed) throw closed()
    if (!this.#opened) throw new Error("the Bitwarden session is not open")
  }

  #guard(signal: AbortSignal): AbortSignal {
    if (this.#closed) throw closed()
    return AbortSignal.any([signal, this.#lifetime.signal])
  }

  #api(): ApiOptions {
    return {
      transport: this.#options.transport,
      endpoints: this.#options.server,
      accessToken: (signal) => this.#accessToken(signal),
    }
  }

  #keyring(profile: ProfileRecord): Keyring {
    return openKeyring(profile, this.keys.masterKey)
  }

  #login(signal: AbortSignal): Promise<LoginToken> {
    return login(
      {
        transport: this.#options.transport,
        endpoints: this.#options.server,
        clientId: this.#options.clientId,
        clientSecret: this.keys.clientSecret,
        deviceIdentifier: this.#deviceIdentifier,
        now: this.#options.now,
      },
      signal,
    )
  }

  async #accessToken(signal: AbortSignal): Promise<string> {
    if (this.#closed) throw closed()
    const token = this.#token
    if (token !== undefined && this.#options.now() < token.expiresAt - TOKEN_MARGIN_MS) {
      return token.accessToken
    }
    const pending = this.#loginPromise
    if (pending !== undefined) return pending
    const started = this.#login(signal).then((fresh) => {
      this.#token = { accessToken: fresh.accessToken, expiresAt: fresh.expiresAt }
      return fresh.accessToken
    })
    this.#loginPromise = started
    try {
      return await started
    } finally {
      if (this.#loginPromise === started) this.#loginPromise = undefined
    }
  }

  async #find(ref: VaultItemRef, signal: AbortSignal): Promise<Found | undefined> {
    if (!isVaultId(ref.vaultId) || !isUuid(ref.itemId)) return undefined
    const guarded = this.#guard(signal)
    const profile = await profileOf(this.#api(), guarded)
    const cipher = await cipherOf(this.#api(), ref.itemId, guarded)
    if (cipher === undefined || cipher.id !== ref.itemId) return undefined
    if (vaultIdOf(cipher) !== ref.vaultId) return undefined
    if (!isUsable(cipher)) return undefined
    return { cipher, profile }
  }
}

function revealFieldOf(ref: VaultFieldRef): "password" | "otp" {
  if (ref.kind === "passkey") {
    throw new Error("this provider reads passkeys through the passkey method")
  }
  if (ref.kind === "password" && ref.fieldId === "password") return "password"
  if (ref.kind === "otp" && ref.fieldId === "totp") return "otp"
  throw new Error("this login has no such field")
}

export function createBitwardenSession(options: BitwardenSessionOptions): BitwardenSession {
  return new BitwardenSessionImpl(options)
}
