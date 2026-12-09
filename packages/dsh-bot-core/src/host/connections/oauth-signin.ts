import type { BotConnectionProvider, BotOAuthConnectionProvider } from "../../connector-contract"
import {
  CONNECTION_CALLBACK_PATH,
  type ConnectionAccount,
  type ConnectionAttemptView,
  type ConnectionAuthorization,
  signInOriginOf,
} from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import type { OAuthClients } from "./clients"
import {
  accountNameOf,
  type CompleteSignIn,
  namedAccountName,
  type SignInAccount,
} from "./complete-signin"
import type { ConnectionRecord } from "./domain"
import {
  authorizationUrl,
  type ClientCredentials,
  exchangeCode,
  type OAuthFetch,
  type OAuthTokens,
} from "./oauth"
import type { ConnectionServices } from "./services"
import { ATTEMPT_TTL_MS, createSignInAttempts, type SignInAttempt } from "./sign-in-attempts"
import { parseSignInRequest, type SignInRequestDeps } from "./sign-in-request"
import { messageOf } from "./texts"
import type { ConnectionTokens } from "./tokens"
import type { ConnectionVault } from "./vault"

export interface OAuthSignInDeps extends SignInRequestDeps {
  complete: CompleteSignIn
  vault: Pick<ConnectionVault, "writeGrant" | "removeGrant">
  tokens: Pick<ConnectionTokens, "remember">
  clients: Pick<OAuthClients, "register">
  client(provider: string): Promise<ClientCredentials | undefined>
  fetch: OAuthFetch
  secret(): string
  challenge(verifier: string): string
  newAttemptId(): string
  now(): number
  later(ms: number, work: () => void): () => void
  deadline(ms: number): AbortSignal
}

export type SignInOutcome =
  | { readonly ok: true; readonly provider: string; readonly connection: ConnectionRecord }
  | { readonly ok: false; readonly status: number; readonly reason: string }

export interface OAuthSignIn {
  start(request: unknown): Promise<ConnectionAuthorization>
  callback(query: URLSearchParams): Promise<SignInOutcome>
  attempts(): readonly ConnectionAttemptView[]
  subscribe(listener: () => void): () => void
  dispose(): void
}

const EXCHANGE_TIMEOUT_MS = 30_000

interface OAuthAttempt extends SignInAttempt {
  readonly state: string
  readonly verifier: string
  readonly redirectUri: string
  readonly scopes: readonly string[]
  readonly label?: string
  readonly name?: string
}

export function oauthProviderOf(
  provider: BotConnectionProvider,
): asserts provider is BotOAuthConnectionProvider {
  if (provider.kind !== "oauth") {
    throw new Error(`${provider.name} does not sign in with OAuth`)
  }
}

function grantedServices(
  services: ConnectionServices,
  provider: string,
  granted: readonly string[],
): readonly string[] {
  return services
    .of(provider)
    .filter((service) => service.scopes.every((scope) => granted.includes(scope)))
    .map((service) => service.connectorId)
}

export function createOAuthSignIn(deps: OAuthSignInDeps): OAuthSignIn {
  const attempts = createSignInAttempts<OAuthAttempt>({
    expires: (attempt) => attempt.view.state.kind === "waiting",
    expired: () => {},
    now: deps.now,
    later: deps.later,
  })

  const identifyWith = async (
    provider: BotOAuthConnectionProvider,
    accessToken: string,
  ): Promise<ConnectionAccount> => {
    const identify = provider.identify
    if (identify === undefined) throw new Error(`${provider.name} does not identify its accounts`)
    return identify.call(provider, accessToken, deps.deadline(EXCHANGE_TIMEOUT_MS))
  }

  const clientFor = async (
    provider: BotOAuthConnectionProvider,
    redirectUri: string,
  ): Promise<ClientCredentials> => {
    const found = await deps.client(provider.id)
    if (found !== undefined) return found
    const rule = provider.client ?? { kind: "configured" }
    if (rule.kind === "registered") {
      await deps.clients.register(provider.id, redirectUri, deps.deadline(EXCHANGE_TIMEOUT_MS))
      const registered = await deps.client(provider.id)
      if (registered !== undefined) return registered
    }
    throw new Error(`set up the ${provider.name} OAuth client in the dsh-bots settings first`)
  }

  const finish = async (
    attempt: OAuthAttempt,
    provider: BotOAuthConnectionProvider,
    tokens: OAuthTokens,
  ): Promise<ConnectionRecord> => {
    const refreshToken = tokens.refreshToken
    if (refreshToken === undefined) {
      throw new Error(
        `${provider.name} returned no refresh token; remove DeepSeek Harness's access in the account's settings and sign in again`,
      )
    }
    const granted = tokens.scopes ?? attempt.scopes
    const services = grantedServices(deps.services, provider.id, granted)
    if (!attempt.view.services.some((service) => services.includes(service))) {
      throw new Error("the access the connectors need was not granted on the consent screen")
    }
    let account: SignInAccount
    let suggestedLabel: string
    let subjectOfGrant: (connectionId: string) => string
    let email: string | undefined
    if (attempt.name === undefined) {
      const identified = await identifyWith(provider, tokens.accessToken)
      account = { kind: "verified", account: identified }
      suggestedLabel = accountNameOf(identified)
      subjectOfGrant = () => identified.subject
      email = identified.email
    } else {
      account = { kind: "named", name: attempt.name }
      suggestedLabel = attempt.name
      subjectOfGrant = (id) => id
    }
    const record = await deps.complete({
      provider: provider.id,
      account,
      authority: {
        kind: "oauth",
        issuer: provider.oauth.tokenEndpoint,
        grantedScopes: [...granted],
      },
      ...(attempt.view.connectionId === undefined
        ? {}
        : { connectionId: attempt.view.connectionId }),
      ...(attempt.label === undefined ? {} : { label: attempt.label }),
      ...(attempt.view.subject === undefined ? {} : { subject: attempt.view.subject }),
      suggestedLabel,
      services: () => services,
      secrets: {
        keep: (id) =>
          deps.vault.writeGrant(id, {
            version: 1,
            refreshToken,
            scopes: granted,
            subject: subjectOfGrant(id),
            ...(email === undefined ? {} : { email }),
          }),
        drop: (id) => deps.vault.removeGrant(id),
      },
    })
    deps.tokens.remember(record.id, tokens)
    return record
  }

  return {
    async start(input) {
      const request = parseSignInRequest(input, deps, { kind: "oauth", extraKeys: ["origin"] })
      const { provider } = request
      oauthProviderOf(provider)
      const origin = signInOriginOf(request.extra.origin)
      const redirectUri = `${origin}${CONNECTION_CALLBACK_PATH}`
      const client = await clientFor(provider, redirectUri)
      const name =
        provider.identity === "named"
          ? namedAccountName(request.label, request.existing)
          : undefined
      const services = [...new Set([...(request.existing?.services ?? []), ...request.services])]
      const scopes = [
        ...new Set([
          ...provider.oauth.identityScopes,
          ...deps.services
            .of(provider.id)
            .filter((service) => services.includes(service.connectorId))
            .flatMap((service) => service.scopes),
        ]),
      ]
      const state = deps.secret()
      const verifier = deps.secret()
      const now = deps.now()
      const id = deps.newAttemptId()
      const attempt: OAuthAttempt = {
        view: {
          id,
          provider: provider.id,
          services,
          ...(request.existing === undefined ? {} : { connectionId: request.existing.id }),
          ...(request.subject === undefined ? {} : { subject: request.subject }),
          startedAt: now,
          expiresAt: now + ATTEMPT_TTL_MS,
          state: { kind: "waiting" },
        },
        state,
        verifier,
        redirectUri,
        scopes,
        ...(request.label === undefined ? {} : { label: request.label }),
        ...(name === undefined ? {} : { name }),
      }
      attempts.add(attempt)
      const email = request.existing?.account.email
      return {
        attemptId: id,
        url: authorizationUrl(provider.oauth, {
          clientId: client.clientId,
          redirectUri,
          scopes,
          state,
          codeChallenge: deps.challenge(verifier),
          ...(email === undefined ? {} : { loginHint: email }),
        }),
        redirectUri,
        expiresAt: attempt.view.expiresAt,
      }
    },
    async callback(query) {
      const one = (name: string) => {
        const values = query.getAll(name)
        return values.length === 1 ? values[0] : undefined
      }
      const state = one("state")
      const attempt =
        state === undefined
          ? undefined
          : attempts.find(
              (candidate) => candidate.state === state && candidate.view.state.kind === "waiting",
            )
      if (attempt === undefined) {
        return {
          ok: false,
          status: 400,
          reason: "This sign-in is not known or has expired. Start it again from DeepSeek Harness.",
        }
      }
      const fail = (reason: string | ConnectorText, status: number): SignInOutcome => {
        const text = typeof reason === "string" ? { en: reason } : reason
        attempts.settle(attempt, { kind: "failed", reason: text, at: deps.now() })
        return { ok: false, status, reason: text.en }
      }
      const provider = deps.providers.get(attempt.view.provider)
      if (provider === undefined) {
        return fail(
          {
            en: "the provider is not registered now",
            ja: "このプロバイダーは今は登録されていません",
          },
          503,
        )
      }
      if (provider.kind !== "oauth") {
        return fail(
          {
            en: `${provider.name} does not sign in with OAuth`,
            ja: `${provider.name} は OAuth でサインインしません`,
          },
          503,
        )
      }
      const error = one("error")
      if (error !== undefined) {
        const description = one("error_description")
        const detail = `${error}${description === undefined ? "" : ` (${description})`}`
        return fail(
          {
            en: `${provider.name} did not grant access: ${detail}`,
            ja: `${provider.name} がアクセスを許可しませんでした: ${detail}`,
          },
          400,
        )
      }
      const code = one("code")
      if (code === undefined || code === "") {
        return fail(
          { en: "the provider sent no code", ja: "プロバイダーがコードを送りませんでした" },
          400,
        )
      }
      attempts.move(attempt, { kind: "exchanging" })
      try {
        const client = await deps.client(provider.id)
        if (client === undefined) {
          return fail(
            {
              en: `the ${provider.name} OAuth client is not set up`,
              ja: `${provider.name} の OAuth クライアントが設定されていません`,
            },
            503,
          )
        }
        const tokens = await exchangeCode(
          deps.fetch,
          provider.oauth.tokenEndpoint,
          client,
          { code, codeVerifier: attempt.verifier, redirectUri: attempt.redirectUri },
          provider.oauth.tokenParameters ?? {},
          deps.deadline(EXCHANGE_TIMEOUT_MS),
        )
        const connection = await finish(attempt, provider, tokens)
        attempts.settle(attempt, {
          kind: "connected",
          connectionId: connection.id,
          at: deps.now(),
        })
        return { ok: true, provider: provider.name, connection }
      } catch (cause) {
        return fail(messageOf(cause), 502)
      }
    },
    attempts: () => attempts.views(),
    subscribe: (listener) => attempts.subscribe(listener),
    dispose: () => attempts.dispose(),
  }
}
