import type { ConnectorSubject, ConnectorText } from "./connectors"

export type ConnectionStatus = "active" | "needs-reauth" | "revoked" | "error"

export const CONNECTION_STATUSES: readonly ConnectionStatus[] = [
  "active",
  "needs-reauth",
  "revoked",
  "error",
]

export interface ConnectionAccount {
  readonly subject: string
  readonly email?: string
  readonly displayName?: string
}

export type ConnectionMethod = "oauth" | "managed" | "credential" | "secret"

export interface ConnectorConnectionInfo {
  readonly id: string
  readonly provider: string
  readonly method: ConnectionMethod
  readonly services: readonly string[]
  readonly label: string
  readonly account: ConnectionAccount
  readonly status: ConnectionStatus
  readonly statusReason?: ConnectorText
  readonly createdAt: number
  readonly authorizedAt: number
}

export interface OAuthConnectionView extends ConnectorConnectionInfo {
  readonly method: "oauth"
  readonly grantedScopes: readonly string[]
  readonly bots: readonly string[]
}

export interface ManagedConnectionView extends ConnectorConnectionInfo {
  readonly method: "managed"
  readonly bots: readonly string[]
}

export interface CredentialConnectionView extends ConnectorConnectionInfo {
  readonly method: "credential"
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly bots: readonly string[]
}

export interface SecretConnectionView extends ConnectorConnectionInfo {
  readonly method: "secret"
  readonly bots: readonly string[]
}

export type ConnectionView =
  | OAuthConnectionView
  | ManagedConnectionView
  | CredentialConnectionView
  | SecretConnectionView

export interface ConnectionServiceView {
  readonly connectorId: string
  readonly name: string
  readonly scopes: readonly string[]
}

export type OAuthClientKind = "configured" | "registered"

export type OAuthClientAuthMethod = "none" | "client_secret_post" | "client_secret_basic"

export const OAUTH_CLIENT_AUTH_METHODS: readonly OAuthClientAuthMethod[] = [
  "none",
  "client_secret_post",
  "client_secret_basic",
]

export interface OAuthClientView {
  readonly kind: OAuthClientKind
  readonly clientId?: string
  readonly secretSet: boolean
  readonly configured: boolean
}

export interface OAuthClientRegistration {
  readonly clientId: string
  readonly clientSecret?: string
  readonly tokenEndpointAuthMethod: OAuthClientAuthMethod
}

const OAUTH_CLIENT_ID = /^[\x21-\x7e]{1,512}$/

export const MAX_OAUTH_CLIENT_SECRET = 512

export function oauthClientRegistrationOf(value: unknown, what: string): OAuthClientRegistration {
  if (typeof value !== "object" || value === null) {
    throw new Error(`${what} registered no OAuth client`)
  }
  const { clientId, clientSecret, tokenEndpointAuthMethod } = value as Record<string, unknown>
  if (typeof clientId !== "string" || !OAUTH_CLIENT_ID.test(clientId)) {
    throw new Error(`${what} registered a client id that is not printable characters`)
  }
  if (
    typeof tokenEndpointAuthMethod !== "string" ||
    !isOAuthClientAuthMethod(tokenEndpointAuthMethod)
  ) {
    throw new Error(
      `${what} registered a client that uses an authentication dsh-bots does not know`,
    )
  }
  if (tokenEndpointAuthMethod === "none") {
    return { clientId, tokenEndpointAuthMethod }
  }
  if (
    typeof clientSecret !== "string" ||
    clientSecret === "" ||
    clientSecret.length > MAX_OAUTH_CLIENT_SECRET
  ) {
    throw new Error(`${what} registered a client without a usable secret`)
  }
  return { clientId, clientSecret, tokenEndpointAuthMethod }
}

export function isOAuthClientAuthMethod(value: string): value is OAuthClientAuthMethod {
  return (OAUTH_CLIENT_AUTH_METHODS as readonly string[]).includes(value)
}

export const CONNECTION_PROVIDER_FAILURE_CODES = [
  "unsupported-host",
  "missing-loader",
  "missing-pass",
  "missing-gpg",
  "missing-gpgconf",
  "bridge-start",
  "bridge-version",
  "bridge-install",
  "bridge-setup",
  "bridge-busy",
  "bridge-ports",
  "bridge-keychain",
  "bridge-update",
  "bridge-stopped",
  "bridge-missing",
  "bridge-prepare",
] as const

export type ConnectionProviderFailureCode = (typeof CONNECTION_PROVIDER_FAILURE_CODES)[number]

export type ConnectionProviderReadiness =
  | { readonly state: "preparing"; readonly step?: string }
  | { readonly state: "ready" }
  | {
      readonly state: "failed"
      readonly code: ConnectionProviderFailureCode
      readonly reason: string
    }

export type ConnectionIdentity = "named"

export type CredentialServerRule =
  | {
      readonly kind: "asked"
      readonly label: ConnectorText
      readonly help?: ConnectorText
      readonly example: string
    }
  | { readonly kind: "fixed"; readonly url: string }

export type CredentialField =
  | {
      readonly key: string
      readonly kind: "secret"
      readonly label: ConnectorText
      readonly help?: ConnectorText
      readonly pattern?: string
      readonly maxLength: number
    }
  | {
      readonly key: string
      readonly kind: "text"
      readonly label: ConnectorText
      readonly help?: ConnectorText
      readonly required: boolean
      readonly pattern?: string
      readonly maxLength: number
    }

export const MAX_CREDENTIAL_FIELDS = 8

export const MAX_SECRET_FIELDS = 32

export const MAX_CREDENTIAL_FIELD_LENGTH = 4096

export const MAX_SECRET_FIELD_LENGTH = 8192

export const CREDENTIAL_FIELD_KEY = /^[a-z][a-z0-9-]{0,31}$/

export const MAX_CREDENTIAL_SERVER_LENGTH = 2048

export function credentialFieldRequired(field: CredentialField): boolean {
  switch (field.kind) {
    case "secret":
      return true
    case "text":
      return field.required
  }
}

export function credentialPatternMatches(field: CredentialField, value: string): boolean {
  return field.pattern === undefined || new RegExp(field.pattern, "u").test(value)
}

export function credentialServerHost(server: string): string {
  return new URL(server).host
}

export function credentialServerPlain(server: string): boolean {
  return new URL(server).protocol === "http:"
}

export type ConnectionMethodView =
  | { readonly kind: "oauth"; readonly client: OAuthClientView; readonly callbackPath: string }
  | { readonly kind: "managed"; readonly readiness: ConnectionProviderReadiness }
  | {
      readonly kind: "credential"
      readonly server: CredentialServerRule
      readonly fields: readonly CredentialField[]
    }
  | { readonly kind: "secret"; readonly fields: readonly CredentialField[] }

export type CredentialMethodView = Extract<ConnectionMethodView, { readonly kind: "credential" }>

export type SecretMethodView = Extract<ConnectionMethodView, { readonly kind: "secret" }>

export type KeyMethodView = CredentialMethodView | SecretMethodView

export interface ConnectorConnectionListing {
  readonly connectionId: string
  readonly label: string
}

export interface ConnectionProviderView {
  readonly id: string
  readonly name: string
  readonly services: readonly ConnectionServiceView[]
  readonly method: ConnectionMethodView
  readonly identity?: ConnectionIdentity
  readonly development: boolean
  readonly guide?: string
}

export type ManagedSignInFieldKind = "text" | "email" | "secret" | "code"

export const MANAGED_SECRET_FIELD_KINDS: readonly ManagedSignInFieldKind[] = ["secret", "code"]

export const MAX_SIGN_IN_FIELD_LENGTH = 1024

export type ManagedSignInField =
  | {
      readonly key: string
      readonly kind: "text" | "email"
      readonly required: boolean
      readonly value?: string
    }
  | { readonly key: string; readonly kind: "secret" | "code"; readonly required: boolean }

export type ManagedSignInStep =
  | {
      readonly kind: "form"
      readonly id: string
      readonly fields: readonly ManagedSignInField[]
    }
  | { readonly kind: "open-url"; readonly id: string; readonly url: string }

export interface ConnectionAttemptView {
  readonly id: string
  readonly provider: string
  readonly services: readonly string[]
  readonly connectionId?: string
  readonly subject?: ConnectorSubject
  readonly startedAt: number
  readonly expiresAt: number
  readonly state: ConnectionAttemptState
}

export type ConnectionAttemptState =
  | { readonly kind: "waiting" }
  | { readonly kind: "exchanging" }
  | { readonly kind: "step"; readonly stepId: string }
  | { readonly kind: "submitting"; readonly stepId: string }
  | { readonly kind: "connected"; readonly connectionId: string; readonly at: number }
  | { readonly kind: "failed"; readonly reason: ConnectorText; readonly at: number }
  | { readonly kind: "cancelled"; readonly at: number }

export type ConnectionAttemptDetail =
  | {
      readonly live: true
      readonly attempt: ConnectionAttemptView
      readonly step: ManagedSignInStep
      readonly problem?: ConnectorText
    }
  | { readonly live: false; readonly attempt: ConnectionAttemptView }

export const MANAGED_ATTEMPT_FAILED: ConnectorText = {
  en: "The sign-in did not finish.",
  ja: "サインインは完了しませんでした。",
}

export interface BotConnectionsSnapshot {
  readonly providers: readonly ConnectionProviderView[]
  readonly connections: readonly ConnectionView[]
  readonly attempts: readonly ConnectionAttemptView[]
  readonly removals: readonly ConnectionRemovalView[]
}

export type OAuthSecretChange =
  | { readonly op: "keep" }
  | { readonly op: "set"; readonly value: string }
  | { readonly op: "clear" }

export interface OAuthClientChange {
  readonly clientId: string
  readonly clientSecret: OAuthSecretChange
}

export interface ConnectionAuthorizeRequest {
  readonly provider: string
  readonly services: readonly string[]
  readonly label?: string
  readonly subject?: ConnectorSubject
  readonly connectionId?: string
  readonly origin: string
}

export type ConnectionBeginRequest =
  | {
      readonly provider: string
      readonly services: readonly string[]
      readonly label?: string
      readonly subject?: ConnectorSubject
    }
  | {
      readonly provider: string
      readonly connectionId: string
      readonly label?: string
      readonly subject?: ConnectorSubject
    }

export type CredentialConnectRequest =
  | {
      readonly provider: string
      readonly services: readonly string[]
      readonly server?: string
      readonly values: Readonly<Record<string, string>>
      readonly plainHttp?: true
      readonly label?: string
      readonly subject?: ConnectorSubject
    }
  | {
      readonly provider: string
      readonly connectionId: string
      readonly values: Readonly<Record<string, string>>
      readonly plainHttp?: true
      readonly label?: string
      readonly subject?: ConnectorSubject
    }

export type CredentialConnectResult =
  | { readonly connected: true; readonly view: ConnectionView }
  | { readonly connected: false; readonly reason: ConnectorText }

export interface ConnectionStepAnswer {
  readonly values: Readonly<Record<string, string>>
}

export interface ConnectionAuthorization {
  readonly attemptId: string
  readonly url: string
  readonly redirectUri: string
  readonly expiresAt: number
}

export type ConnectionRemoval =
  | { readonly connectionId: string; readonly revoked: true }
  | { readonly connectionId: string; readonly revoked: false; readonly reason: string }

export interface ConnectionRemovalView {
  readonly connectionId: string
  readonly provider: string
  readonly label: string
  readonly email?: string
  readonly since: number
  readonly problem?: string
}

export interface BotConnectionsApi {
  watch(signal?: AbortSignal): AsyncIterable<BotConnectionsSnapshot>
  configureClient(provider: string, change: OAuthClientChange): Promise<ConnectionProviderView>
  authorize(request: ConnectionAuthorizeRequest): Promise<ConnectionAuthorization>
  begin(request: ConnectionBeginRequest): Promise<ConnectionAttemptView>
  submit(
    attemptId: string,
    stepId: string,
    answer: ConnectionStepAnswer,
  ): Promise<ConnectionAttemptView>
  cancel(attemptId: string): Promise<ConnectionAttemptView>
  watchAttempt(attemptId: string, signal?: AbortSignal): AsyncIterable<ConnectionAttemptDetail>
  connectCredential(request: CredentialConnectRequest): Promise<CredentialConnectResult>
  rename(connectionId: string, label: string): Promise<ConnectionView>
  assign(botId: string, connectionId: string, assigned: boolean): Promise<ConnectionView>
  disconnect(connectionId: string): Promise<ConnectionRemoval>
}

export const CONNECTION_CALLBACK_PATH = "/bot-core/oauth/callback"

export function signInOriginOf(input: unknown): string {
  if (typeof input !== "string") throw new Error("origin must be the Web UI's origin")
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new Error("origin is not a URL")
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== input) {
    throw new Error("origin must be an http(s) origin without a path")
  }
  return url.origin
}

export const MAX_CONNECTION_LABEL = 60

export function connectionLabelProblem(label: string): string | undefined {
  const trimmed = label.trim()
  if (trimmed === "") return "the label is empty"
  if (trimmed.length > MAX_CONNECTION_LABEL)
    return `the label is longer than ${MAX_CONNECTION_LABEL} characters`
  if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) return "the label has control characters"
  return undefined
}

export function connectionName(
  connection: Pick<ConnectorConnectionInfo, "label" | "account">,
): string {
  const { email } = connection.account
  return email === undefined || email.toLowerCase() === connection.label.toLowerCase()
    ? connection.label
    : `${connection.label} <${email}>`
}

export type ConnectorEventDelivery = "off" | "notify" | "queue"

export const CONNECTOR_EVENT_DELIVERIES: readonly ConnectorEventDelivery[] = [
  "off",
  "notify",
  "queue",
]
