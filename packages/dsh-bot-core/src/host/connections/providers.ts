import type {
  BotConnectionProvider,
  BotConnectionProviderBase,
  BotCredentialConnectionProvider,
  BotManagedConnectionProvider,
  BotOAuthConnectionProvider,
  BotSecretConnectionProvider,
} from "../../connector-contract"
import {
  CREDENTIAL_FIELD_KEY,
  MAX_CREDENTIAL_FIELD_LENGTH,
  MAX_CREDENTIAL_FIELDS,
  MAX_SECRET_FIELD_LENGTH,
  MAX_SECRET_FIELDS,
} from "../../shared/connections"
import { checkServer } from "./credential-server"
import { HEADER_NAME } from "./credential-text"

const ID = /^[a-z][a-z0-9-]*$/

const SECRET_FIELD_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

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

function textParametersProblem(value: unknown, what: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return `${what} must be text values by name`
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key.trim() === "" || typeof entry !== "string") return `${what} must be text values by name`
  }
  return undefined
}

function oauthClientProblem(
  provider: BotOAuthConnectionProvider,
  what: string,
): string | undefined {
  const { client } = provider
  if (client === undefined) return undefined
  if (typeof client !== "object" || client === null) return `${what}: client is not a rule`
  switch (client.kind) {
    case "configured":
      return Object.keys(client).length === 1
        ? undefined
        : `${what}: a configured client takes no other values`
    case "registered": {
      const keys = Object.keys(client)
      if (keys.length !== 2 || !keys.includes("register")) {
        return `${what}: a registered client is a register function and nothing else`
      }
      return isFunction(client.register) ? undefined : `${what}: client.register is not a function`
    }
    default:
      return `${what}: client is neither configured nor registered`
  }
}

function oauthProblem(provider: BotOAuthConnectionProvider, what: string): string | undefined {
  if (provider.identity === "named") {
    if (provider.identify !== undefined) {
      return `${what}: a named oauth provider does not identify its accounts`
    }
  } else if (!isFunction(provider.identify)) {
    return `${what} has no identify`
  }
  const clientProblem = oauthClientProblem(provider, what)
  if (clientProblem !== undefined) return clientProblem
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
  return textParametersProblem(oauth.tokenParameters, `${what}: oauth.tokenParameters`)
}

function managedProblem(
  provider: BotManagedConnectionProvider<unknown>,
  what: string,
): string | undefined {
  if (provider.identity !== undefined) {
    return `${what}: identity "${provider.identity}" is not part of a managed provider`
  }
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

function fieldProblem(
  field: unknown,
  keys: Set<string>,
  what: string,
  limit: number,
  keyPattern = CREDENTIAL_FIELD_KEY,
): string | undefined {
  if (typeof field !== "object" || field === null)
    return `${what} has a field that is not an object`
  const { key, kind, label, help, pattern, maxLength } = field as Record<string, unknown>
  if (typeof key !== "string" || !keyPattern.test(key) || key.length > 64) {
    return keyPattern === SECRET_FIELD_KEY
      ? `${what} has a field key that is not letters, digits and _, starting with a letter or _`
      : `${what} has a field key that is not lower-case letters, digits and -, starting with a letter (at most 32)`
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
    maxLength > limit
  ) {
    return `${named} has a maxLength that is not 1 to ${limit}`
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

const isFixedServer = (
  server: unknown,
): server is { readonly kind: "fixed"; readonly url: unknown } =>
  typeof server === "object" && server !== null && (server as { kind?: unknown }).kind === "fixed"

function fixedServerProblem(url: unknown, what: string): string | undefined {
  const checked = checkServer(url)
  if (!checked.ok) return `${what}: server.url is not an http or https URL`
  return undefined
}

function askedServerProblem(server: unknown, what: string): string | undefined {
  if (typeof server !== "object" || server === null) return `${what} has no server label`
  if ((server as { kind?: unknown }).kind !== "asked") {
    return `${what}: server is neither asked nor fixed`
  }
  const { label, help, example } = server as Record<string, unknown>
  if (!hasEnglish(label)) return `${what} has no server label`
  if (help !== undefined && !hasEnglish(help)) return `${what} has a server help without English`
  if (typeof example !== "string" || example.trim() === "") {
    return `${what} has no server example`
  }
  return undefined
}

function credentialProblem(
  provider: BotCredentialConnectionProvider<unknown>,
  what: string,
): string | undefined {
  if (!isFunction(provider.verify)) return `${what} has no verify`
  if (!isFunction(provider.open)) return `${what} has no open`
  const { server, fields, http } = provider
  const serverProblem = isFixedServer(server)
    ? fixedServerProblem(server.url, what)
    : askedServerProblem(server, what)
  if (serverProblem !== undefined) return serverProblem
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_CREDENTIAL_FIELDS) {
    return `${what} has 1 to ${MAX_CREDENTIAL_FIELDS} fields`
  }
  const keys = new Set<string>()
  for (const field of fields) {
    const problem = fieldProblem(field, keys, what, MAX_CREDENTIAL_FIELD_LENGTH)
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

function secretProblem(
  provider: BotSecretConnectionProvider<unknown>,
  what: string,
): string | undefined {
  if (provider.identity !== "named") return `${what}: secret providers name their accounts`
  if ("server" in provider || "http" in provider || "verify" in provider) {
    return `${what}: a secret provider has no server, http or verify`
  }
  if (!isFunction(provider.open)) return `${what} has no open`
  const { fields } = provider
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_SECRET_FIELDS) {
    return `${what} has 1 to ${MAX_SECRET_FIELDS} fields`
  }
  const keys = new Set<string>()
  for (const field of fields) {
    const problem = fieldProblem(field, keys, what, MAX_SECRET_FIELD_LENGTH, SECRET_FIELD_KEY)
    if (problem !== undefined) return problem
  }
  if (fields.some((field) => field.kind !== "secret")) {
    return `${what}: the fields of a secret provider are all secrets`
  }
  return undefined
}

function servicesProblem(provider: BotConnectionProviderBase, what: string): string | undefined {
  const services = provider.services
  if (services === undefined) return undefined
  if (!Array.isArray(services)) return `${what}: services must be a list of connector ids`
  const seen = new Set<string>()
  for (const service of services) {
    if (typeof service !== "string" || !ID.test(service)) {
      return `${what}: the service ${JSON.stringify(service)} is not a connector id`
    }
    if (service === "connector") {
      return `${what}: the service "connector" is bot-core's own connector id`
    }
    if (seen.has(service)) return `${what} names the service "${service}" twice`
    seen.add(service)
  }
  return undefined
}

function baseProblem(provider: BotConnectionProviderBase): string | undefined {
  if (typeof provider.id !== "string" || !ID.test(provider.id)) {
    return "the provider id must be lower-case letters, digits and -, starting with a letter"
  }
  const what = `provider "${provider.id}"`
  if (provider.identity !== undefined && provider.identity !== "named") {
    return `${what}: identity is not "named"`
  }
  if (typeof provider.name !== "string" || provider.name.trim() === "") return `${what} has no name`
  const services = servicesProblem(provider, what)
  if (services !== undefined) return services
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
    case "secret":
      return secretProblem(provider, what)
    default:
      return `${what} has a kind that is not oauth, managed, credential or secret`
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
