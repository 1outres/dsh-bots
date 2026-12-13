import { ServerFailure } from "../server/failure"

export interface OrganizationRecord {
  readonly id: string
  readonly name: string
  readonly key?: string
}

export interface ProfileRecord {
  readonly id: string
  readonly email: string
  readonly key: string
  readonly privateKey?: string
  readonly organizations: readonly OrganizationRecord[]
}

export interface PasskeyRecord {
  readonly credentialId?: string
  readonly keyType?: string
  readonly keyAlgorithm?: string
  readonly keyCurve?: string
  readonly keyValue?: string
  readonly rpId?: string
  readonly userHandle?: string
  readonly counter?: string
}

export interface UriRecord {
  readonly uri: string
  readonly uriChecksum?: string
}

export interface LoginRecord {
  readonly username?: string
  readonly password?: string
  readonly totp?: string
  readonly uris: readonly UriRecord[]
  readonly fido2Credentials: readonly PasskeyRecord[]
}

export interface CipherRecord {
  readonly id: string
  readonly type: number
  readonly name: string
  readonly organizationId?: string
  readonly key?: string
  readonly deletedDate?: string
  readonly reprompt: number
  readonly revisionDate?: string
  readonly login?: LoginRecord
}

export interface SyncRecord {
  readonly profile: ProfileRecord
  readonly ciphers: readonly CipherRecord[]
}

const invalid = () => new ServerFailure("invalid-response")

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

function textOf(value: unknown): string {
  if (typeof value !== "string") throw invalid()
  return value
}

function optionalText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return textOf(value)
}

function arrayOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw invalid()
  return value
}

function numberOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid()
  return value
}

function readOrganization(value: unknown): OrganizationRecord {
  const record = recordOf(value)
  return {
    id: textOf(record.id),
    name: textOf(record.name),
    key: optionalText(record.key),
  }
}

export function readProfile(value: unknown): ProfileRecord {
  const record = recordOf(value)
  return {
    id: textOf(record.id),
    email: textOf(record.email),
    key: textOf(record.key),
    privateKey: optionalText(record.privateKey),
    organizations: arrayOf(record.organizations).map(readOrganization),
  }
}

function readUri(value: unknown): UriRecord {
  const record = recordOf(value)
  return { uri: textOf(record.uri), uriChecksum: optionalText(record.uriChecksum) }
}

function readPasskey(value: unknown): PasskeyRecord {
  const record = recordOf(value)
  return {
    credentialId: optionalText(record.credentialId),
    keyType: optionalText(record.keyType),
    keyAlgorithm: optionalText(record.keyAlgorithm),
    keyCurve: optionalText(record.keyCurve),
    keyValue: optionalText(record.keyValue),
    rpId: optionalText(record.rpId),
    userHandle: optionalText(record.userHandle),
    counter: optionalText(record.counter),
  }
}

function readLogin(value: unknown): LoginRecord {
  const record = recordOf(value)
  return {
    username: optionalText(record.username),
    password: optionalText(record.password),
    totp: optionalText(record.totp),
    uris: record.uris === undefined ? [] : arrayOf(record.uris).map(readUri),
    fido2Credentials:
      record.fido2Credentials === undefined || record.fido2Credentials === null
        ? []
        : arrayOf(record.fido2Credentials).map(readPasskey),
  }
}

export function readCipher(value: unknown): CipherRecord {
  const record = recordOf(value)
  const login = record.login
  return {
    id: textOf(record.id),
    type: numberOf(record.type),
    name: textOf(record.name),
    organizationId: optionalText(record.organizationId),
    key: optionalText(record.key),
    deletedDate: optionalText(record.deletedDate),
    reprompt: record.reprompt === undefined ? 0 : numberOf(record.reprompt),
    revisionDate: optionalText(record.revisionDate),
    login: login === undefined || login === null ? undefined : readLogin(login),
  }
}

export function readSync(value: unknown): SyncRecord {
  const record = recordOf(value)
  return {
    profile: readProfile(record.profile),
    ciphers: arrayOf(record.ciphers).map(readCipher),
  }
}
