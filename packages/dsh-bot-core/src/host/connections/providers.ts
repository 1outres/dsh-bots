import type {
  BotConnectionProvider,
  BotConnectionProviderBase,
  BotCredentialConnectionProvider,
  BotManagedConnectionProvider,
  BotOAuthConnectionProvider,
} from "../../connector-contract"
import {
  CREDENTIAL_FIELD_KEY,
  MAX_CREDENTIAL_FIELD_LENGTH,
  MAX_CREDENTIAL_FIELDS,
} from "../../shared/connections"
import { HEADER_NAME } from "./credential-text"

const ID = /^[a-z][a-z0-9-]*$/

const isUrl = (value: unknown) => {
  if (typeof value !== "string") return false
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}

const isFunction = (value: unknown) => typeof value === "function"

function oauthProblem(provider: BotOAuthConnectionProvider, what: string): string | undefined {
  if (!isFunction(provider.identify)) return `${what} has no identify`
  const { oauth } = provider
  if (typeof oauth !== "object" || oauth === null) return `${what} has no oauth endpoints`
  for (const key of ["authorizationEndpoint", "tokenEndpoint"] as const) {
    if (!isUrl(oauth[key])) return `${what}: oauth.${key} is not an http(s) URL`
  }
  if (oauth.revocationEndpoint !== undefined && !isUrl(oauth.revocationEndpoint)) {
    return `${what}: oauth.revocationEndpoint is not an http(s) URL`
  }
  if (
    !Array.isArray(oauth.identityScopes) ||
    oauth.identityScopes.some((scope) => typeof scope !== "string" || scope.trim() === "")
  ) {
    return `${what}: oauth.identityScopes must be scope names`
  }
  const parameters = oauth.authorizationParameters ?? {}
  if (Object.values(parameters).some((value) => typeof value !== "string")) {
    return `${what}: oauth.authorizationParameters must be text`
  }
  return undefined
}

function managedProblem(
  provider: BotManagedConnectionProvider<unknown>,
  what: string,
): string | undefined {
  const { readiness, signIn, accounts } = provider
  if (
    typeof readiness !== "object" ||
    readiness === null ||
    !isFunction(readiness.read) ||
    !isFunction(readiness.subscribe)
  ) {
    return `${what} has no readiness with read and subscribe`
  }
  if (typeof signIn !== "object" || signIn === null || !isFunction(signIn.begin)) {
    return `${what} has no signIn.begin`
  }
  if (
    typeof accounts !== "object" ||
    accounts === null ||
    !isFunction(accounts.read) ||
    !isFunction(accounts.subscribe)
  ) {
    return `${what} has no accounts with read and subscribe`
  }
  if (!isFunction(provider.open)) return `${what} has no open`
  if (!isFunction(provider.remove)) return `${what} has no remove`
  return undefined
}

const KEPT_HEADERS = ["cookie", "host"]

const hasEnglish = (text: unknown) =>
  typeof text === "object" &&
  text !== null &&
  typeof (text as { en?: unknown }).en === "string" &&
  (text as { en: string }).en.trim() !== ""

const isPattern = (pattern: string) => {
  try {
    new RegExp(pattern, "u")
    return true
  } catch {
    return false
  }
}

function fieldProblem(field: unknown, keys: Set<string>, what: string): string | undefined {
  if (typeof field !== "object" || field === null)
    return `${what} has a field that is not an object`
  const { key, kind, label, help, pattern, maxLength } = field as Record<string, unknown>
  if (typeof key !== "string" || !CREDENTIAL_FIELD_KEY.test(key)) {
    return `${what} has a field key that is not lower-case letters, digits and -, starting with a letter (at most 32)`
  }
  if (keys.has(key)) return `${what} has the field "${key}" twice`
  keys.add(key)
  const named = `${what}: the field "${key}"`
  if (kind !== "secret" && kind !== "text") return `${named} has a kind that is not secret or text`
  if (!hasEnglish(label)) return `${named} has no English label`
  if (help !== undefined && !hasEnglish(help)) return `${named} has a help without English`
  if (
    typeof maxLength !== "number" ||
    !Number.isInteger(maxLength) ||
    maxLength < 1 ||
    maxLength > MAX_CREDENTIAL_FIELD_LENGTH
  ) {
    return `${named} has a maxLength that is not 1 to ${MAX_CREDENTIAL_FIELD_LENGTH}`
  }
  if (pattern !== undefined && (typeof pattern !== "string" || !isPattern(pattern))) {
    return `${named} has a pattern that is not a regular expression`
  }
  if (kind === "text" && typeof (field as { required?: unknown }).required !== "boolean") {
    return `${named} does not say if it is required`
  }
  return undefined
}

function authorizationProblem(authorization: unknown, what: string): string | undefined {
  if (typeof authorization !== "object" || authorization === null) {
    return `${what}: http.authorization is not bearer or a header`
  }
  const { kind, name } = authorization as { kind?: unknown; name?: unknown }
  switch (kind) {
    case "bearer":
      return undefined
    case "header":
      if (
        typeof name !== "string" ||
        !HEADER_NAME.test(name) ||
        KEPT_HEADERS.includes(name.toLowerCase())
      ) {
        return `${what}: http.authorization names a header that cannot carry the key`
      }
      return undefined
    default:
      return `${what}: http.authorization is not bearer or a header`
  }
}

function credentialProblem(
  provider: BotCredentialConnectionProvider<unknown>,
  what: string,
): string | undefined {
  if (!isFunction(provider.verify)) return `${what} has no verify`
  if (!isFunction(provider.open)) return `${what} has no open`
  const { server, fields, http } = provider
  if (typeof server !== "object" || server === null || !hasEnglish(server.label)) {
    return `${what} has no server label`
  }
  if (server.help !== undefined && !hasEnglish(server.help)) {
    return `${what} has a server help without English`
  }
  if (typeof server.example !== "string" || server.example.trim() === "") {
    return `${what} has no server example`
  }
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_CREDENTIAL_FIELDS) {
    return `${what} has 1 to ${MAX_CREDENTIAL_FIELDS} fields`
  }
  const keys = new Set<string>()
  for (const field of fields) {
    const problem = fieldProblem(field, keys, what)
    if (problem !== undefined) return problem
  }
  const secrets = fields.filter((field) => field.kind === "secret").map((field) => field.key)
  if (secrets.length === 0) return `${what} has no secret field`
  if (typeof http !== "object" || http === null) return `${what} has no http`
  if (typeof http.secret !== "string" || !secrets.includes(http.secret)) {
    return `${what}: http.secret is not one of its secret fields`
  }
  const authorization = authorizationProblem(http.authorization, what)
  if (authorization !== undefined) return authorization
  if (
    !Array.isArray(http.rejected) ||
    http.rejected.some((status) => !Number.isInteger(status) || status < 400 || status > 599)
  ) {
    return `${what}: http.rejected must be HTTP statuses from 400 to 599`
  }
  return undefined
}

function baseProblem(provider: BotConnectionProviderBase): string | undefined {
  if (typeof provider.id !== "string" || !ID.test(provider.id)) {
    return "the provider id must be lower-case letters, digits and -, starting with a letter"
  }
  const what = `provider "${provider.id}"`
  if (typeof provider.name !== "string" || provider.name.trim() === "") return `${what} has no name`
  if (
    provider.guide !== undefined &&
    !(isUrl(provider.guide) && provider.guide.startsWith("https:"))
  ) {
    return `${what}: guide is not an https URL`
  }
  return undefined
}

export function providerProblem(provider: BotConnectionProvider): string | undefined {
  if (typeof provider !== "object" || provider === null) return "the provider is not an object"
  const base = baseProblem(provider)
  if (base !== undefined) return base
  const what = `provider "${provider.id}"`
  switch (provider.kind) {
    case "oauth":
      return oauthProblem(provider, what)
    case "managed":
      return managedProblem(provider, what)
    case "credential":
      return credentialProblem(provider, what)
    default:
      return `${what} has a kind that is not oauth, managed or credential`
  }
}

export interface ConnectionProviders {
  register(provider: BotConnectionProvider): () => void
  get(providerId: string): BotConnectionProvider | undefined
  list(): readonly BotConnectionProvider[]
  subscribe(listener: () => void): () => void
}

export function createConnectionProviders(): ConnectionProviders {
  const entries = new Map<string, BotConnectionProvider>()
  const listeners = new Set<() => void>()
  const publish = () => {
    for (const listener of [...listeners]) listener()
  }
  return {
    register(provider) {
      const problem = providerProblem(provider)
      if (problem !== undefined) throw new Error(`bot-core: ${problem}`)
      if (entries.has(provider.id)) {
        throw new Error(`bot-core: provider "${provider.id}" is already registered`)
      }
      entries.set(provider.id, provider)
      publish()
      return () => {
        if (entries.get(provider.id) !== provider) return
        entries.delete(provider.id)
        publish()
      }
    },
    get: (providerId) => entries.get(providerId),
    list: () => [...entries.values()],
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
