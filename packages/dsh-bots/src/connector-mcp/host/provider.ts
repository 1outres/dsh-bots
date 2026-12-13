import type {
  BotConnectionProvider,
  BotCredentialConnectionProvider,
  BotOAuthClientRule,
  BotOAuthConnectionProvider,
  BotSecretConnectionProvider,
  ConnectorText,
  CredentialCheck,
  CredentialOpened,
  CredentialVerification,
  McpOAuthDiscovery,
  McpServerDefinition,
  OAuthAccess,
  OAuthClientRegistration,
  SecretOpened,
} from "@loutres/dsh-bot-core"
import {
  MAX_SECRET_FIELD_LENGTH,
  MCP_ACCOUNT_TOKEN_MAX,
  mcpProviderIdOf,
  SecretBytes,
} from "@loutres/dsh-bot-core"
import { createHttpTransport, type McpHttpSender, openMcpSession } from "@loutres/dsh-bot-core/mcp"
import type { McpServerRecord } from "./definition"
import { preferredAuthMethod, registerOAuthClient } from "./discovery"
import { mcpFailureOf } from "./failures"
import {
  CALL_TIMEOUT_MS,
  credentialSender,
  fetchSender,
  LIST_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  MCP_CLIENT_INFO,
  type McpFetch,
  oauthSender,
  START_TIMEOUT_MS,
} from "./sender"
import { verifyText } from "./texts"

export const MCP_TOKEN_FIELD = "token"

const REGISTRATION_TIMEOUT_MS = 20_000

export interface McpHttpAccess {
  readonly kind: "http"
  readonly sender: McpHttpSender
}

export interface McpOAuthAccess {
  readonly kind: "oauth"
  readonly access: OAuthAccess
}

export interface McpSecretAccess {
  readonly kind: "secret"
  readonly values: Readonly<Record<string, SecretBytes>>
}

export type McpAccess = McpHttpAccess | McpOAuthAccess | McpSecretAccess

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function mcpOAuthAccessOf(value: unknown): McpOAuthAccess {
  if (!isRecord(value) || typeof value.token !== "function" || typeof value.reject !== "function") {
    throw new Error("this account does not sign in with OAuth")
  }
  const access = value as {
    readonly token: OAuthAccess["token"]
    readonly reject: OAuthAccess["reject"]
  }
  return {
    kind: "oauth",
    access: {
      token: (options) => access.token(options),
      reject: (reason: ConnectorText) => access.reject(reason),
    },
  }
}

export function mcpAccessOf(value: unknown): McpAccess {
  if (!isRecord(value)) throw new Error("this account is not an account of an MCP server")
  switch (value.kind) {
    case "http": {
      if (!isRecord(value.sender) || typeof value.sender.send !== "function") {
        throw new Error("this account is not an account of an MCP server")
      }
      const sender = value.sender as { readonly send: McpHttpSender["send"] }
      return { kind: "http", sender: { send: (request) => sender.send(request) } }
    }
    case "secret": {
      if (
        !isRecord(value.values) ||
        Object.values(value.values).some((entry) => !(entry instanceof SecretBytes))
      ) {
        throw new Error("this account is not an account of an MCP server")
      }
      const values: Record<string, SecretBytes> = {}
      for (const [key, entry] of Object.entries(value.values)) {
        if (!(entry instanceof SecretBytes)) {
          throw new Error("this account is not an account of an MCP server")
        }
        values[key] = entry
      }
      return { kind: "secret", values }
    }
    default:
      if (typeof value.token === "function" && typeof value.reject === "function") {
        return mcpOAuthAccessOf(value)
      }
      throw new Error("this account is not an account of an MCP server")
  }
}

export function mcpHttpAccessOf(value: unknown): McpHttpAccess {
  const access = mcpAccessOf(value)
  if (access.kind !== "http") throw new Error("this account does not speak over HTTP")
  return access
}

export function mcpSecretAccessOf(value: unknown): McpSecretAccess {
  const access = mcpAccessOf(value)
  if (access.kind !== "secret") throw new Error("this account has no secret values")
  return access
}

export function mcpAccountSender(
  definition: McpServerDefinition,
  access: unknown,
  fetch: McpFetch,
): McpHttpSender {
  if (definition.transport.kind !== "http") {
    throw new Error("only an HTTP MCP server sends requests over HTTP")
  }
  const server = definition.transport.url
  switch (definition.auth.kind) {
    case "none":
      return fetchSender(fetch, server)
    case "header":
      return mcpHttpAccessOf(access).sender
    case "oauth":
      return oauthSender(mcpOAuthAccessOf(access).access, fetchSender(fetch, server))
  }
}

export const NOT_A_HEADER_SERVER =
  "this server does not use a header token, so it has no account to connect"

export const NOT_A_SECRET_SERVER =
  "this server has no account environment variables, so it has no account to connect"

export const NOT_AN_OAUTH_SERVER =
  "this server does not sign in with OAuth, so it has no account to connect"

export function refusalOf(error: unknown): ConnectorText {
  return verifyText(mcpFailureOf(error))
}

async function checkToken(check: CredentialCheck, signal: AbortSignal): Promise<void> {
  const session = await openMcpSession({
    transport: createHttpTransport({
      sender: credentialSender(check.http),
      maxResponseBytes: MAX_RESPONSE_BYTES,
      timeoutMs: CALL_TIMEOUT_MS,
    }),
    deadline: (ms) => AbortSignal.timeout(ms),
    clientInfo: MCP_CLIENT_INFO,
    timeouts: { start: START_TIMEOUT_MS, list: LIST_TIMEOUT_MS },
    signal,
  })
  await session.close()
}

function headerProvider(
  definition: McpServerDefinition,
  transport: Extract<McpServerDefinition["transport"], { kind: "http" }>,
  auth: Extract<McpServerDefinition["auth"], { kind: "header" }>,
): BotCredentialConnectionProvider<McpHttpAccess> {
  const server = transport.url
  return {
    kind: "credential",
    id: mcpProviderIdOf(definition.id),
    name: definition.name,
    identity: "named",
    services: [definition.id],
    server: { kind: "fixed", url: server },
    fields: [
      {
        key: MCP_TOKEN_FIELD,
        kind: "secret",
        label: { en: "Token", ja: "トークン" },
        help: {
          en: "The token this MCP server accepts. It is kept on the Host and never shown to the model.",
          ja: "この MCP サーバが受け付けるトークンです。Host に保存され、モデルには渡りません。",
        },
        pattern: "^\\S+$",
        maxLength: MCP_ACCOUNT_TOKEN_MAX,
      },
    ],
    http: {
      secret: MCP_TOKEN_FIELD,
      authorization:
        auth.header.kind === "bearer"
          ? { kind: "bearer" }
          : { kind: "header", name: auth.header.name },
      rejected: [401],
    },
    async verify(check, signal): Promise<CredentialVerification> {
      try {
        await checkToken(check, signal)
        return { ok: true }
      } catch (error) {
        return { ok: false, reason: refusalOf(error) }
      }
    },
    open(opened: CredentialOpened): McpHttpAccess {
      return { kind: "http", sender: credentialSender(opened.http) }
    },
  }
}

export interface McpProviderDeps {
  readonly fetch: McpFetch
}

function clientRuleOf(
  definition: McpServerDefinition,
  discovery: McpOAuthDiscovery,
  deps: McpProviderDeps,
): BotOAuthClientRule {
  const endpoint = discovery.registrationEndpoint
  if (endpoint === undefined) return { kind: "configured" }
  return {
    kind: "registered",
    register: (request, signal): Promise<OAuthClientRegistration> =>
      registerOAuthClient(
        {
          fetch: deps.fetch,
          signal: AbortSignal.any([signal, AbortSignal.timeout(REGISTRATION_TIMEOUT_MS)]),
        },
        {
          endpoint,
          name: definition.name,
          redirectUri: request.redirectUri,
          scopes: discovery.scopes,
          authMethod: preferredAuthMethod(discovery.tokenEndpointAuthMethods),
        },
      ),
  }
}

function oauthProvider(
  definition: McpServerDefinition,
  discovery: McpOAuthDiscovery,
  deps: McpProviderDeps,
): BotOAuthConnectionProvider {
  return {
    kind: "oauth",
    id: mcpProviderIdOf(definition.id),
    name: definition.name,
    identity: "named",
    services: [definition.id],
    client: clientRuleOf(definition, discovery, deps),
    oauth: {
      authorizationEndpoint: discovery.authorizationEndpoint,
      tokenEndpoint: discovery.tokenEndpoint,
      ...(discovery.revocationEndpoint === undefined
        ? {}
        : { revocationEndpoint: discovery.revocationEndpoint }),
      identityScopes: [...discovery.scopes],
      authorizationParameters: { resource: discovery.resource },
      tokenParameters: { resource: discovery.resource },
    },
  }
}

function secretProvider(
  definition: McpServerDefinition,
  transport: Extract<McpServerDefinition["transport"], { kind: "stdio" }>,
): BotSecretConnectionProvider<McpSecretAccess> {
  return {
    kind: "secret",
    id: mcpProviderIdOf(definition.id),
    name: definition.name,
    identity: "named",
    services: [definition.id],
    fields: transport.accountEnv.map((name) => ({
      key: name,
      kind: "secret" as const,
      label: { en: name },
      maxLength: MAX_SECRET_FIELD_LENGTH,
    })),
    open(opened: SecretOpened): McpSecretAccess {
      return { kind: "secret", values: opened.values }
    },
  }
}

export function mcpProvider(record: McpServerRecord, deps: McpProviderDeps): BotConnectionProvider {
  const { definition } = record
  const { transport, auth } = definition
  if (transport.kind === "http" && auth.kind === "oauth") {
    if (record.oauth === undefined) {
      throw new Error(`${definition.name} has no authorization server yet`)
    }
    return oauthProvider(definition, record.oauth, deps)
  }
  if (transport.kind === "http" && auth.kind === "header") {
    return headerProvider(definition, transport, auth)
  }
  if (transport.kind === "stdio" && transport.accountEnv.length > 0) {
    if (auth.kind !== "none") throw new Error(NOT_A_SECRET_SERVER)
    return secretProvider(definition, transport)
  }
  throw new Error(transport.kind === "http" ? NOT_A_HEADER_SERVER : NOT_A_SECRET_SERVER)
}
