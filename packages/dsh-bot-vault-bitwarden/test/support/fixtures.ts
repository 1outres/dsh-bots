import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export type FixtureName = "pbkdf2" | "argon2id"

export interface FixtureKdf {
  readonly algorithm: "pbkdf2" | "argon2id"
  readonly iterations: number
  readonly memory?: number
  readonly parallelism?: number
}

export interface FixtureAccount {
  readonly dir: FixtureName
  readonly email: string
  readonly masterPassword: string
  readonly userId: string
  readonly clientId: string
  readonly clientSecret: string
  readonly deviceIdentifier: string
  readonly deviceName: string
  readonly deviceType: number
  readonly kdf: FixtureKdf
}

export interface FixturePasskey {
  readonly counter: string
  readonly creationDate: string
  readonly credentialId: string
  readonly discoverable: string
  readonly keyAlgorithm: string
  readonly keyCurve: string
  readonly keyType: string
  readonly keyValue: string
  readonly keyValueDerHex: string
  readonly rpId: string
  readonly rpName: string
  readonly userHandle: string
  readonly userName: string
}

export interface FixtureLogin {
  readonly username: string | null
  readonly password: string | null
  readonly totp: string | null
  readonly uris: readonly string[]
  readonly fido2Credentials: readonly FixturePasskey[] | null
}

export interface FixtureItem {
  readonly id: string
  readonly type: number
  readonly name: string
  readonly reprompt: number
  readonly deleted: boolean
  readonly vaultId: string
  readonly hasCipherKey: boolean
  readonly login: FixtureLogin | null
  readonly notes: string | null
  readonly card: Readonly<Record<string, string>> | null
}

export interface FixturePlaintext {
  readonly server: string
  readonly account: FixtureAccount
  readonly organization: {
    readonly id: string
    readonly name: string
    readonly collectionId: string
    readonly collectionName: string
  }
  readonly items: Readonly<Record<string, FixtureItem>>
  readonly cipherKeys: Readonly<Record<string, boolean>>
}

export interface Fixture {
  readonly name: FixtureName
  readonly server: string
  readonly plaintext: FixturePlaintext
  readonly token: Readonly<Record<string, unknown>>
  readonly profile: Readonly<Record<string, unknown>>
  readonly sync: Readonly<Record<string, unknown>>
  cipher(id: string): Readonly<Record<string, unknown>>
}

const directory = fileURLToPath(new URL("../fixtures", import.meta.url))

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T
}

export function fixture(name: FixtureName): Fixture {
  const base = join(directory, name)
  return {
    name,
    server: "https://vault.lab.local",
    plaintext: readJson<FixturePlaintext>(join(base, "plaintext.json")),
    token: readJson<Record<string, unknown>>(join(base, "token.json")),
    profile: readJson<Record<string, unknown>>(join(base, "profile.json")),
    sync: readJson<Record<string, unknown>>(join(base, "sync.json")),
    cipher(id) {
      return readJson<Record<string, unknown>>(join(base, "ciphers", `${id}.json`))
    },
  }
}

export function itemOf(data: Fixture, key: string): FixtureItem {
  const item = data.plaintext.items[key]
  if (item === undefined) throw new Error(`no fixture item ${key}`)
  return item
}
