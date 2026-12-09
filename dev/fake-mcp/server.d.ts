export interface FakeMcpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  readonly annotations?: Record<string, unknown>
}

export interface FakeMcpSeen {
  readonly headers: Record<string, string>
  readonly body: { readonly method?: string; readonly id?: number; readonly [key: string]: unknown }
}

export interface FakeMcpResult {
  readonly content: readonly Record<string, unknown>[]
  readonly isError?: boolean
  readonly structuredContent?: unknown
}

export interface FakeMcp {
  readonly server: unknown
  readonly origin: string
  readonly url: string
  readonly seen: readonly FakeMcpSeen[]
  readonly deleted: readonly (string | undefined)[]
  readonly changed: number
  readonly sessions: readonly string[]
  calls(method: string): readonly FakeMcpSeen[]
  headersOf(method: string): readonly Record<string, string>[]
  setTools(tools: readonly FakeMcpTool[]): void
  setReply(reply: "json" | "sse"): void
  setToken(token: string | undefined, header?: string): void
  setForbidden(forbidden: boolean, scope?: string): void
  setOAuth(oauth: FakeMcpOAuthOptions | undefined): void
  setProtocolVersion(version: string): void
  setResult(
    name: string,
    result: FakeMcpResult | ((args: Record<string, unknown>) => FakeMcpResult),
  ): void
  listChanged(): void
  expire(): void
  listen(port?: number, host?: string): Promise<string>
  close(): Promise<void>
}

export interface FakeMcpOAuthOptions {
  readonly authorizationServer?: string
  readonly authorizationServers?: readonly string[]
  readonly scopes?: readonly string[]
  readonly protectedResource?: "path" | "root" | "none"
  readonly metadataPath?: string
  readonly resource?: string
  readonly scope?: string
  readonly acceptToken?: (token: string) => boolean
}

export interface FakeMcpOptions {
  readonly path?: string
  readonly tools?: readonly FakeMcpTool[]
  readonly reply?: "json" | "sse"
  readonly token?: string
  readonly header?: string
  readonly protocolVersion?: string
  readonly oauth?: FakeMcpOAuthOptions
}

export interface FakeAuthClient {
  readonly clientId: string
  readonly clientSecret?: string
  readonly tokenEndpointAuthMethod?: string
  readonly redirectUris?: readonly string[]
  readonly name?: string
}

export interface FakeAuthServerOptions {
  readonly issuerPath?: string
  readonly metadataMode?: "insert" | "append" | "oidc"
  readonly registration?: boolean
  readonly authMethods?: readonly string[]
  readonly scopes?: readonly string[]
  readonly expiresIn?: number
}

export interface FakeAuthServer {
  readonly server: unknown
  readonly url: string
  readonly registrations: readonly Record<string, unknown>[]
  readonly authorizeRequests: readonly Record<string, string>[]
  readonly tokenRequests: readonly {
    readonly form: Record<string, string>
    readonly headers: Record<string, string>
  }[]
  readonly clients: readonly FakeAuthClient[]
  acceptsToken(token: string): boolean
  addClient(client: FakeAuthClient): void
  setMetadataMode(mode: "insert" | "append" | "oidc"): void
  setOfferS256(offered: boolean): void
  setRegistration(offered: boolean): void
  setAuthMethods(methods: readonly string[]): void
  setIssuerOverride(value: string | undefined): void
  setResource(value: string | undefined): void
  setExpiresIn(seconds: number): void
  invalidateTokens(): void
  listen(port?: number, host?: string): Promise<string>
  close(): Promise<void>
}

export function createFakeAuthServer(options?: FakeAuthServerOptions): FakeAuthServer

export function createFakeMcp(options?: FakeMcpOptions): FakeMcp
export function nextRequestId(): number

export interface FakeStdioMcp {
  reply(message: {
    readonly id?: number
    readonly method?: string
    readonly params?: unknown
  }): Record<string, unknown> | undefined
  setTools(tools: readonly FakeMcpTool[]): void
  setResult(
    name: string,
    result: FakeMcpResult | ((args: Record<string, unknown>) => FakeMcpResult),
  ): void
}

export function createStdioMcp(options?: FakeMcpOptions): FakeStdioMcp
