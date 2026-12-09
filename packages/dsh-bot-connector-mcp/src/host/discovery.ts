import {
  isOAuthClientAuthMethod,
  type McpOAuthDiscovery,
  type OAuthClientAuthMethod,
  type OAuthClientRegistration,
  oauthClientRegistrationOf,
} from "@1outres/dsh-bot-core"
import { z } from "zod"
import { MCP_CLIENT_INFO, type McpFetch } from "./sender"

export class DiscoveryError extends Error {
  override readonly name = "DiscoveryError"
}

export interface McpHttpDeps {
  readonly fetch: McpFetch
  readonly signal: AbortSignal
}

export interface McpDiscoveryDeps extends McpHttpDeps {
  readonly serverUrl: string
  readonly scopes: readonly string[]
  readonly now: () => number
}

const TIMEOUT_MS = 10_000

const MAX_BYTES = 256 * 1024

const PROTOCOL_VERSION = "2025-06-18"

const RESOURCE_WELL_KNOWN = "/.well-known/oauth-protected-resource"

const AUTHORIZATION_WELL_KNOWN = "/.well-known/oauth-authorization-server"

const OPENID_WELL_KNOWN = "/.well-known/openid-configuration"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const registrationSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1).optional(),
  token_endpoint_auth_method: z.string().min(1).optional(),
})

const resourceMetadataSchema = z.object({
  resource: z.string().min(1),
  authorization_servers: z.array(z.string().min(1)).optional(),
  scopes_supported: z.array(z.string().min(1)).optional(),
})

const authorizationServerSchema = z.object({
  issuer: z.string().min(1),
  authorization_endpoint: z.string().min(1),
  token_endpoint: z.string().min(1),
  registration_endpoint: z.string().min(1).optional(),
  revocation_endpoint: z.string().min(1).optional(),
  scopes_supported: z.array(z.string().min(1)).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
})

function checkedUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new DiscoveryError(`"${value}" is not a URL`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new DiscoveryError(`"${value}" is not an http or https URL`)
  }
  return url
}

function resourceOf(value: string): string {
  const url = checkedUrl(value)
  return url.pathname === "/" ? url.origin : url.href
}

function pathOf(url: URL): string {
  return url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "")
}

const inserted = (url: URL, wellKnown: string): string => `${url.origin}${wellKnown}${pathOf(url)}`

const appended = (url: URL, wellKnown: string): string => `${url.origin}${pathOf(url)}${wellKnown}`

function distinct(urls: readonly string[]): readonly string[] {
  return [...new Set(urls)]
}

export function resourceMetadataUrls(serverUrl: string): readonly string[] {
  const url = checkedUrl(serverUrl)
  return distinct([inserted(url, RESOURCE_WELL_KNOWN), `${url.origin}${RESOURCE_WELL_KNOWN}`])
}

export function authorizationMetadataUrls(authorizationServer: string): readonly string[] {
  const url = checkedUrl(authorizationServer)
  return distinct([
    inserted(url, AUTHORIZATION_WELL_KNOWN),
    appended(url, AUTHORIZATION_WELL_KNOWN),
    appended(url, OPENID_WELL_KNOWN),
  ])
}

function challengeParameters(headers: Readonly<Record<string, string>>): Map<string, string> {
  const value = headers["www-authenticate"] ?? ""
  const parameters = new Map<string, string>()
  const pattern = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g
  for (const match of value.matchAll(pattern)) {
    const name = match[1]
    if (name === undefined) continue
    parameters.set(name.toLowerCase(), match[2] ?? match[3] ?? "")
  }
  return parameters
}

export function challengeScopes(parameters: ReadonlyMap<string, string>): readonly string[] {
  const value = parameters.get("scope")
  if (value === undefined) return []
  return value.split(/\s+/).filter((scope) => scope !== "")
}

async function readBody(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
  if (body === null) return new Uint8Array(0)
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      throw new DiscoveryError(`an answer was longer than ${max} bytes`)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return bytes
}

interface Answer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

async function call(
  deps: McpHttpDeps,
  url: string,
  init: {
    readonly method: "GET" | "POST"
    readonly headers: Record<string, string>
    readonly body?: Uint8Array
  },
): Promise<Answer> {
  const signal = AbortSignal.any([deps.signal, AbortSignal.timeout(TIMEOUT_MS)])
  const response = await deps.fetch(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body === undefined
      ? {}
      : { body: new Uint8Array(init.body) as Uint8Array<ArrayBuffer> }),
    redirect: "manual",
    signal,
  })
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value
  })
  const bytes = await readBody(response.body, MAX_BYTES)
  if (response.status < 200 || response.status >= 300) {
    return { status: response.status, headers, body: undefined }
  }
  const text = new TextDecoder().decode(bytes)
  try {
    return { status: 200, headers, body: text === "" ? undefined : JSON.parse(text) }
  } catch {
    throw new DiscoveryError(`${url} did not answer with JSON`)
  }
}

function unreachable(url: string, error: unknown): DiscoveryError {
  return new DiscoveryError(`${url} did not answer: ${messageOf(error)}`)
}

async function probe(
  deps: McpDiscoveryDeps,
  serverUrl: string,
): Promise<Readonly<Record<string, string>>> {
  const body = new TextEncoder().encode(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
      },
    }),
  )
  const answer = await call(deps, serverUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body,
  }).catch((error: unknown) => {
    throw unreachable(serverUrl, error)
  })
  if (answer.status === 401) return answer.headers
  if (answer.status === 200) {
    throw new DiscoveryError(
      "the server answered without asking for a token, so it does not use OAuth",
    )
  }
  throw new DiscoveryError(`the server answered ${answer.status} instead of asking for a token`)
}

async function firstJson(
  deps: McpDiscoveryDeps,
  urls: readonly string[],
  what: string,
): Promise<{ readonly url: string; readonly body: unknown }> {
  const failures: string[] = []
  for (const url of urls) {
    const answer = await call(deps, url, {
      method: "GET",
      headers: { accept: "application/json" },
    }).catch((error: unknown) => {
      throw unreachable(url, error)
    })
    if (answer.status === 200 && answer.body !== undefined) return { url, body: answer.body }
    failures.push(`${url} answered ${answer.status}`)
  }
  throw new DiscoveryError(`${what} could not be read: ${failures.join("; ")}`)
}

function parsed<T>(schema: z.ZodType<T>, body: unknown, url: string, what: string): T {
  const result = schema.safeParse(body)
  if (!result.success) {
    const at = result.error.issues[0]?.path.join(".") ?? ""
    throw new DiscoveryError(
      `${url} is not ${what}${at === "" ? "" : `: ${at} is missing or wrong`}`,
    )
  }
  return result.data
}

export function preferredAuthMethod(
  methods: readonly OAuthClientAuthMethod[],
): OAuthClientAuthMethod {
  if (methods.includes("none")) return "none"
  if (methods.includes("client_secret_basic")) return "client_secret_basic"
  if (methods.includes("client_secret_post")) return "client_secret_post"
  return "client_secret_basic"
}

export async function discoverOAuth(deps: McpDiscoveryDeps): Promise<McpOAuthDiscovery> {
  const resource = resourceOf(deps.serverUrl)
  const challenge = challengeParameters(await probe(deps, deps.serverUrl))
  const named = challenge.get("resource_metadata")
  const candidates =
    named === undefined ? resourceMetadataUrls(deps.serverUrl) : [checkedUrl(named).href]
  const metadata = await firstJson(deps, candidates, "the protected resource metadata")
  const resourceMetadata = parsed(
    resourceMetadataSchema,
    metadata.body,
    metadata.url,
    "protected resource metadata",
  )
  if (resourceOf(resourceMetadata.resource) !== resource) {
    throw new DiscoveryError(
      `the protected resource metadata names "${resourceMetadata.resource}", not "${deps.serverUrl}"`,
    )
  }
  const servers = resourceMetadata.authorization_servers ?? []
  const authorizationServer = servers[0]
  if (authorizationServer === undefined) {
    throw new DiscoveryError("the protected resource metadata names no authorization server")
  }
  checkedUrl(authorizationServer)
  const serverMetadata = await firstJson(
    deps,
    authorizationMetadataUrls(authorizationServer),
    "the authorization server metadata",
  )
  const server = parsed(
    authorizationServerSchema,
    serverMetadata.body,
    serverMetadata.url,
    "authorization server metadata",
  )
  if (resourceOf(server.issuer) !== resourceOf(authorizationServer)) {
    throw new DiscoveryError(
      `the authorization server metadata is for "${server.issuer}", not for "${authorizationServer}"`,
    )
  }
  const methods = server.code_challenge_methods_supported ?? []
  if (!methods.includes("S256")) {
    throw new DiscoveryError(
      "the authorization server does not offer PKCE with S256, which dsh-bots needs",
    )
  }
  const authorizationEndpoint = checkedUrl(server.authorization_endpoint).href
  const tokenEndpoint = checkedUrl(server.token_endpoint).href
  const registrationEndpoint =
    server.registration_endpoint === undefined
      ? undefined
      : checkedUrl(server.registration_endpoint).href
  const revocationEndpoint =
    server.revocation_endpoint === undefined
      ? undefined
      : checkedUrl(server.revocation_endpoint).href
  const scopesSupported = resourceMetadata.scopes_supported ?? []
  const asked = challengeScopes(challenge)
  const scopes =
    deps.scopes.length > 0
      ? [...new Set(deps.scopes)]
      : asked.length > 0
        ? [...new Set(asked)]
        : [...scopesSupported]
  return {
    resource,
    resourceMetadataUrl: metadata.url,
    authorizationServer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registrationEndpoint === undefined ? {} : { registrationEndpoint }),
    ...(revocationEndpoint === undefined ? {} : { revocationEndpoint }),
    scopes,
    scopesSupported,
    tokenEndpointAuthMethods: (server.token_endpoint_auth_methods_supported ?? []).filter(
      isOAuthClientAuthMethod,
    ),
    discoveredAt: deps.now(),
  }
}

export interface OAuthClientRegistrationDeps {
  readonly endpoint: string
  readonly name: string
  readonly redirectUri: string
  readonly scopes: readonly string[]
  readonly authMethod: OAuthClientAuthMethod
}

export async function registerOAuthClient(
  http: McpHttpDeps,
  options: OAuthClientRegistrationDeps,
): Promise<OAuthClientRegistration> {
  const body = new TextEncoder().encode(
    JSON.stringify({
      client_name: `dsh-bots (${options.name})`,
      redirect_uris: [options.redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: options.authMethod,
      ...(options.scopes.length === 0 ? {} : { scope: options.scopes.join(" ") }),
    }),
  )
  const answer = await call(http, options.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body,
  }).catch((error: unknown) => {
    throw unreachable(options.endpoint, error)
  })
  if (answer.status !== 200 && answer.status !== 201) {
    throw new DiscoveryError(
      `the authorization server answered ${answer.status} to the client registration`,
    )
  }
  const registration = registrationSchema.safeParse(answer.body)
  if (!registration.success) {
    throw new DiscoveryError("the authorization server gave no client registration")
  }
  const { client_id, client_secret, token_endpoint_auth_method } = registration.data
  return oauthClientRegistrationOf(
    {
      clientId: client_id,
      ...(client_secret === undefined ? {} : { clientSecret: client_secret }),
      tokenEndpointAuthMethod:
        token_endpoint_auth_method ??
        (client_secret === undefined ? "none" : "client_secret_basic"),
    },
    "the authorization server",
  )
}
