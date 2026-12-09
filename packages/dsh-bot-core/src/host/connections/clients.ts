import {
  type OAuthClientAuthMethod,
  type OAuthClientChange,
  type OAuthClientKind,
  type OAuthClientView,
  oauthClientRegistrationOf,
} from "../../shared/connections"
import type { ClientCredentials } from "./oauth"
import type { ConnectionProviders } from "./providers"
import type { ClientEntry, ConnectionStore } from "./store"
import { clientReplacedText, messageOf } from "./texts"
import type { ConnectionVault } from "./vault"

export interface OAuthClientsDeps {
  store: Pick<ConnectionStore, "client" | "setClient" | "list" | "setStatus">
  vault: Pick<ConnectionVault, "clientSecret" | "writeClientSecret">
  providers: Pick<ConnectionProviders, "get">
  warn(message: string): void
}

export interface OAuthClients {
  credentials(provider: string): Promise<ClientCredentials | undefined>
  view(provider: string): OAuthClientView
  load(provider: string): Promise<void>
  configure(provider: string, change: unknown): Promise<void>
  register(provider: string, redirectUri: string, signal: AbortSignal): Promise<OAuthClientView>
  forget(provider: string): Promise<void>
  subscribe(listener: () => void): () => void
}

const CLIENT_ID = /^[\x21-\x7e]{1,512}$/

const MAX_SECRET = 512

const DEFAULT_METHOD: OAuthClientAuthMethod = "client_secret_post"

function parseChange(input: unknown): OAuthClientChange {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the change must be an object")
  }
  const { clientId, clientSecret, ...rest } = input as Record<string, unknown>
  if (Object.keys(rest).length > 0)
    throw new Error(`"${Object.keys(rest)[0]}" is not part of the change`)
  if (typeof clientId !== "string") throw new Error("clientId must be text")
  const id = clientId.trim()
  if (id !== "" && !CLIENT_ID.test(id))
    throw new Error("clientId must be printable characters without spaces")
  const secret = clientSecret as { readonly op?: unknown; readonly value?: unknown } | undefined
  switch (secret?.op) {
    case "keep":
    case "clear":
      return { clientId: id, clientSecret: { op: secret.op } }
    case "set": {
      if (typeof secret.value !== "string") throw new Error("the secret must be text")
      const value = secret.value.trim()
      if (value === "" || value.length > MAX_SECRET || /\s/.test(value)) {
        throw new Error(`the secret must be 1 to ${MAX_SECRET} characters without spaces`)
      }
      return { clientId: id, clientSecret: { op: "set", value } }
    }
    default:
      throw new Error("clientSecret must be keep, set or clear")
  }
}

export function createOAuthClients(deps: OAuthClientsDeps): OAuthClients {
  const secretSet = new Map<string, boolean>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  const kindOf = (provider: string): OAuthClientKind => {
    const entry = deps.providers.get(provider)
    return entry === undefined || entry.kind !== "oauth"
      ? "configured"
      : (entry.client?.kind ?? "configured")
  }
  const viewOf = (provider: string): OAuthClientView => {
    const record = deps.store.client(provider)
    const secret = secretSet.get(provider) === true
    const kind = kindOf(provider)
    const method = record?.authMethod ?? DEFAULT_METHOD
    return {
      kind,
      ...(record === undefined ? {} : { clientId: record.clientId }),
      secretSet: secret,
      configured: record !== undefined && (method === "none" || secret),
    }
  }
  return {
    async credentials(provider) {
      const record = deps.store.client(provider)
      if (record === undefined) return undefined
      const tokenEndpointAuthMethod = record.authMethod ?? DEFAULT_METHOD
      if (tokenEndpointAuthMethod === "none") {
        return { clientId: record.clientId, tokenEndpointAuthMethod }
      }
      const clientSecret = await deps.vault.clientSecret(provider)
      return clientSecret === undefined
        ? undefined
        : { clientId: record.clientId, clientSecret, tokenEndpointAuthMethod }
    },
    view: viewOf,
    async load(provider) {
      try {
        secretSet.set(provider, (await deps.vault.clientSecret(provider)) !== undefined)
      } catch (error) {
        secretSet.set(provider, false)
        deps.warn(
          `bot-core: could not read the OAuth client secret of "${provider}": ${messageOf(error)}`,
        )
      }
      changed()
    },
    async configure(provider, input) {
      const entry = deps.providers.get(provider)
      if (entry?.kind === "oauth" && entry.client?.kind === "registered") {
        throw new Error(`${entry.name} registers its OAuth client itself`)
      }
      const change = parseChange(input)
      if (change.clientSecret.op === "set") {
        await deps.vault.writeClientSecret(provider, change.clientSecret.value)
        secretSet.set(provider, true)
      } else if (change.clientSecret.op === "clear") {
        await deps.vault.writeClientSecret(provider, undefined)
        secretSet.set(provider, false)
      }
      const client: ClientEntry | undefined =
        change.clientId === ""
          ? undefined
          : { clientId: change.clientId, authMethod: DEFAULT_METHOD }
      await deps.store.setClient(provider, client)
      changed()
    },
    async register(provider, redirectUri, signal) {
      const entry = deps.providers.get(provider)
      if (entry === undefined || entry.kind !== "oauth") {
        throw new Error(`the provider "${provider}" does not sign in with OAuth`)
      }
      const rule = entry.client ?? { kind: "configured" }
      if (rule.kind !== "registered") {
        throw new Error(`${entry.name} sets up its OAuth client by hand in the dsh-bots settings`)
      }
      const registered = oauthClientRegistrationOf(
        await rule.register({ redirectUri }, signal),
        entry.name,
      )
      const replaced = deps.store.client(provider) !== undefined
      await deps.store.setClient(provider, {
        clientId: registered.clientId,
        authMethod: registered.tokenEndpointAuthMethod,
      })
      await deps.vault.writeClientSecret(
        provider,
        registered.tokenEndpointAuthMethod === "none" ? undefined : registered.clientSecret,
      )
      secretSet.set(provider, registered.tokenEndpointAuthMethod !== "none")
      if (replaced) {
        const reason = clientReplacedText(entry.name)
        for (const record of deps.store.list()) {
          if (record.provider === provider && record.status === "active") {
            await deps.store.setStatus(record.id, "needs-reauth", reason)
          }
        }
      }
      changed()
      return viewOf(provider)
    },
    async forget(provider) {
      await deps.store.setClient(provider, undefined)
      await deps.vault.writeClientSecret(provider, undefined)
      secretSet.delete(provider)
      changed()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
