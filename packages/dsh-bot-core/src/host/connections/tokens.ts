import type { ConnectionStatus } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import {
  type ClientCredentials,
  OAuthError,
  type OAuthFetch,
  type OAuthTokens,
  refreshAccess,
} from "./oauth"
import type { ConnectionProviders } from "./providers"
import type { ConnectionStore } from "./store"
import { messageOf, statusProblem } from "./texts"
import type { ConnectionVault } from "./vault"

export interface ConnectionTokensDeps {
  store: Pick<ConnectionStore, "get" | "setStatus">
  vault: Pick<ConnectionVault, "grant" | "writeGrant">
  providers: Pick<ConnectionProviders, "get">
  client(provider: string): Promise<ClientCredentials | undefined>
  fetch: OAuthFetch
  now(): number
  deadline(ms: number): AbortSignal
}

export interface ConnectionTokens {
  accessToken(connectionId: string, options?: { readonly refresh?: boolean }): Promise<string>
  remember(connectionId: string, tokens: OAuthTokens): void
  forget(connectionId: string): void
  refuse(connectionId: string, reason: ConnectorText): Promise<void>
}

const MARGIN_MS = 60_000
const REFRESH_TIMEOUT_MS = 30_000

interface Cached {
  readonly token: string
  readonly expiresAt: number
}

export function createConnectionTokens(deps: ConnectionTokensDeps): ConnectionTokens {
  const cache = new Map<string, Cached>()
  const flights = new Map<string, Promise<string>>()

  const refuse = async (
    connectionId: string,
    status: Exclude<ConnectionStatus, "active">,
    reason: string,
  ) => {
    cache.delete(connectionId)
    const text = { en: reason }
    await deps.store.setStatus(connectionId, status, text)
    return new Error(statusProblem("this account", "oauth", status, text))
  }

  const refresh = async (connectionId: string): Promise<string> => {
    const record = deps.store.get(connectionId)
    if (record === undefined) throw new Error("the account is no longer connected")
    const { authority } = record
    if (authority.kind !== "oauth") throw new Error("this account does not sign in with OAuth")
    const provider = deps.providers.get(record.provider)
    if (provider === undefined)
      throw new Error(`the provider "${record.provider}" is not registered now`)
    if (provider.kind !== "oauth") throw new Error(`${provider.name} does not sign in with OAuth`)
    if (provider.oauth.tokenEndpoint !== authority.issuer) {
      throw await refuse(
        connectionId,
        "error",
        `it was signed in at ${authority.issuer}, not at the provider's current token endpoint`,
      )
    }
    const client = await deps.client(record.provider)
    if (client === undefined) throw new Error(`the ${provider.name} OAuth client is not set up`)
    let grant: Awaited<ReturnType<ConnectionVault["grant"]>>
    try {
      grant = await deps.vault.grant(connectionId)
    } catch (error) {
      throw await refuse(connectionId, "error", messageOf(error))
    }
    let tokens: OAuthTokens
    try {
      tokens = await refreshAccess(
        deps.fetch,
        authority.issuer,
        client,
        grant.refreshToken,
        provider.oauth.tokenParameters ?? {},
        deps.deadline(REFRESH_TIMEOUT_MS),
      )
    } catch (error) {
      if (error instanceof OAuthError && error.code === "invalid_grant") {
        throw await refuse(connectionId, "needs-reauth", error.message)
      }
      throw new Error(`could not refresh the access of this account: ${messageOf(error)}`)
    }
    if (tokens.refreshToken !== undefined && tokens.refreshToken !== grant.refreshToken) {
      await deps.vault.writeGrant(connectionId, { ...grant, refreshToken: tokens.refreshToken })
    }
    cache.set(connectionId, {
      token: tokens.accessToken,
      expiresAt: deps.now() + tokens.expiresIn * 1000,
    })
    return tokens.accessToken
  }

  return {
    async accessToken(connectionId, options) {
      const record = deps.store.get(connectionId)
      if (record === undefined) throw new Error("the account is no longer connected")
      if (record.status !== "active") {
        throw new Error(
          `${statusProblem("this account", "oauth", record.status, record.statusReason)} (${record.status})`,
        )
      }
      const cached = cache.get(connectionId)
      if (
        options?.refresh !== true &&
        cached !== undefined &&
        cached.expiresAt - MARGIN_MS > deps.now()
      ) {
        return cached.token
      }
      if (options?.refresh === true) cache.delete(connectionId)
      const running = flights.get(connectionId)
      if (running !== undefined) return running
      const flight = refresh(connectionId).finally(() => flights.delete(connectionId))
      flights.set(connectionId, flight)
      return flight
    },
    remember(connectionId, tokens) {
      cache.set(connectionId, {
        token: tokens.accessToken,
        expiresAt: deps.now() + tokens.expiresIn * 1000,
      })
    },
    forget(connectionId) {
      cache.delete(connectionId)
    },
    async refuse(connectionId, reason) {
      cache.delete(connectionId)
      await deps.store.setStatus(connectionId, "needs-reauth", reason)
    },
  }
}
