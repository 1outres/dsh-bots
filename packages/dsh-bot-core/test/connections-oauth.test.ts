import { btoa } from "node:buffer"
import { describe, expect, it } from "vitest"
import { defineConnectorTool } from "../src/connector-contract"
import type {
  BotConnectionProvider,
  BotConnector,
  BotOAuthConnectionProvider,
  OAuthAccess,
} from "../src/contract"
import type { OAuthFetch } from "../src/host/connections/oauth"
import { providerProblem } from "../src/host/connections/providers"
import type { OAuthConnectionView } from "../src/shared/connections"
import { OAUTH_CLIENT_AUTH_METHODS, type OAuthClientAuthMethod } from "../src/shared/connections"
import { connectionsSetup, OWNER } from "./connections-support"

const RESOURCE = "https://mcp.test/mcp"

const ORIGIN = "https://dsh.example"

const REDIRECT_URI = `${ORIGIN}/bot-core/oauth/callback`

const CLIENT_SECRET = "s3cret"

interface TokenRequest {
  readonly url: string
  readonly form: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string>>
}

function fakeTokenEndpoint(method: OAuthClientAuthMethod) {
  const requests: TokenRequest[] = []
  const codes = new Map<string, string>()
  const refreshes = new Set<string>()
  let issued = 0
  const reply = (status: number, body: unknown) => ({
    status,
    text: async () => JSON.stringify(body),
  })
  const authorized = (
    form: Readonly<Record<string, string>>,
    headers: Readonly<Record<string, string>>,
  ) => {
    switch (method) {
      case "none":
        return form.client_secret === undefined && headers.authorization === undefined
      case "client_secret_post":
        return form.client_secret === CLIENT_SECRET
      case "client_secret_basic":
        return headers.authorization === `Basic ${btoa(`id:${CLIENT_SECRET}`)}`
    }
  }
  const fetch: OAuthFetch = async (url, init) => {
    const form = Object.fromEntries(new URLSearchParams(init.body))
    requests.push({ url, form, headers: init.headers })
    if (!authorized(form, init.headers)) return reply(401, { error: "invalid_client" })
    if (form.grant_type === "authorization_code") {
      const scope = codes.get(form.code ?? "")
      if (scope === undefined) return reply(400, { error: "invalid_grant" })
      codes.delete(form.code ?? "")
      const refresh = `refresh-${++issued}`
      refreshes.add(refresh)
      return reply(200, {
        access_token: `access-${issued}`,
        expires_in: 1,
        refresh_token: refresh,
        scope,
      })
    }
    if (!refreshes.has(form.refresh_token ?? "")) return reply(400, { error: "invalid_grant" })
    return reply(200, { access_token: `access-${++issued}`, expires_in: 3600 })
  }
  return { fetch, requests, codes }
}

interface ProviderOptions {
  readonly method: OAuthClientAuthMethod
  readonly registered?: boolean
}

function namedProvider(options: ProviderOptions): BotOAuthConnectionProvider {
  return {
    kind: "oauth",
    id: "acme",
    name: "Acme",
    identity: "named",
    client:
      options.registered === true
        ? {
            kind: "registered",
            async register(request) {
              registrations.push(request.redirectUri)
              return {
                clientId: "id",
                ...(options.method === "none" ? {} : { clientSecret: CLIENT_SECRET }),
                tokenEndpointAuthMethod: options.method,
              }
            },
          }
        : { kind: "configured" },
    oauth: {
      authorizationEndpoint: "https://as.test/authorize",
      tokenEndpoint: "https://as.test/token",
      identityScopes: ["openid"],
      authorizationParameters: { resource: RESOURCE },
      tokenParameters: { resource: RESOURCE },
    },
  }
}

const registrations: string[] = []

interface SetupOptions extends Partial<ProviderOptions> {
  readonly connectors?: readonly BotConnector<unknown, unknown>[]
}

const inbox: BotConnector<unknown, unknown> = {
  id: "inbox",
  name: "Inbox",
  subjects: ["bot"],
  sessions: "main",
  connections: { kind: "oauth", provider: "acme", scopes: ["mail.read"] },
  tools: [
    defineConnectorTool({
      name: "read",
      description: "Read a message.",
      parameters: { id: { type: "string", required: true } },
      permission: "allow",
      preview: (args) => ({ title: `Read ${args.id}?`, fields: [] }),
      async execute(args) {
        return { data: { id: args.id } }
      },
    }),
  ],
}

async function setup(options: SetupOptions = {}) {
  const method = options.method ?? "client_secret_post"
  const endpoint = fakeTokenEndpoint(method)
  const provider = namedProvider({
    method,
    ...(options.registered === undefined ? {} : { registered: options.registered }),
  })
  const connections = connectionsSetup({
    providers: [provider as BotConnectionProvider],
    connectors: [...(options.connectors ?? [inbox])],
    fetch: endpoint.fetch,
  })
  if (options.registered !== true) {
    await connections.panel.configureClient(OWNER, "acme", {
      clientId: "id",
      clientSecret: { op: "set", value: CLIENT_SECRET },
    })
  }
  const authorize = (request: Record<string, unknown> = {}) =>
    connections.panel.authorize(OWNER, {
      provider: "acme",
      services: ["inbox"],
      origin: ORIGIN,
      label: "Work",
      ...request,
    })
  const connect = async (request: Record<string, unknown> = {}, scope = "openid mail.read") => {
    const authorization = await authorize(request)
    const url = new URL(authorization.url)
    const code = `code-${endpoint.codes.size + 1}`
    endpoint.codes.set(code, scope)
    const outcome = await connections.signIn.callback(
      new URLSearchParams({ state: url.searchParams.get("state") ?? "", code }),
    )
    if (!outcome.ok) throw new Error(outcome.reason)
    return {
      authorization,
      url,
      view: connections.panel.snapshot().connections.at(-1) as OAuthConnectionView,
    }
  }
  return { ...connections, endpoint, provider, authorize, connect, method }
}

const expectResource = (request: TokenRequest | undefined) => {
  expect(request?.form.resource).toBe(RESOURCE)
}

describe("OAuth providers that name their accounts", () => {
  it("accepts the named identity and refuses the ways it cannot work", () => {
    const named = namedProvider({ method: "client_secret_post" })
    expect(providerProblem(named)).toBeUndefined()
    expect(
      providerProblem({
        ...named,
        identify: async () => ({ subject: "u1" }),
      } as unknown as BotConnectionProvider),
    ).toBe('provider "acme": a named oauth provider does not identify its accounts')
    expect(
      providerProblem({
        ...named,
        client: { kind: "registered" },
      } as unknown as BotConnectionProvider),
    ).toBe('provider "acme": a registered client is a register function and nothing else')
    expect(
      providerProblem({
        ...named,
        oauth: { ...named.oauth, tokenParameters: { resource: 1 } },
      } as unknown as BotConnectionProvider),
    ).toBe('provider "acme": oauth.tokenParameters must be text values by name')
  })

  it("names the account, makes the connection its subject, and sends the resource", async () => {
    const setup0 = await setup()
    const { authorization, url, view } = await setup0.connect()
    expect(view.method).toBe("oauth")
    expect(view.label).toBe("Work")
    expect(view.account.subject).toBe(view.id)
    expect(view.account.displayName).toBe("Work")
    expect(view.account.email).toBeUndefined()
    expect(view.grantedScopes).toEqual(["openid", "mail.read"])
    expect(url.searchParams.get("resource")).toBe(RESOURCE)
    expectResource(setup0.endpoint.requests[0])
    expect(setup0.endpoint.requests[0]?.form.client_id).toBe("id")
    expect(authorization.redirectUri).toBe(REDIRECT_URI)
  })

  it("signs the same connection in again by its id and keeps its name", async () => {
    const setup0 = await setup()
    const first = await setup0.connect()
    const again = await setup0.connect({ connectionId: first.view.id })
    expect(again.view.id).toBe(first.view.id)
    expect(again.view.label).toBe("Work")
    expect(again.view.account.displayName).toBe("Work")
    expect(again.view.authorizedAt).toBeGreaterThan(first.view.authorizedAt)
  })

  it("adds a connector to the connection when it signs in again with that connector", async () => {
    const calendar: BotConnector<unknown, unknown> = {
      ...inbox,
      id: "calendar",
      name: "Calendar",
      connections: { kind: "oauth", provider: "acme", scopes: ["cal.read"] },
    }
    const setup0 = await setup({ connectors: [inbox, calendar] })
    const first = await setup0.connect()
    expect(first.view.services).toEqual(["inbox"])
    const again = await setup0.connect(
      { connectionId: first.view.id, services: ["calendar"] },
      "openid mail.read cal.read",
    )
    expect(again.url.searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "mail.read",
      "cal.read",
    ])
    expect(again.view.id).toBe(first.view.id)
    expect(again.view.services).toEqual(["inbox", "calendar"])
  })

  it("sends the resource when it refreshes the access", async () => {
    const setup0 = await setup()
    const { view } = await setup0.connect()
    const token = await setup0.connectionTokens.accessToken(view.id)
    expect(token).toMatch(/^access-/)
    const refresh = setup0.endpoint.requests.at(-1)
    expect(refresh?.form.grant_type).toBe("refresh_token")
    expectResource(refresh)
  })

  it("marks the account for another sign-in when the server refuses its access", async () => {
    const setup0 = await setup()
    const { view } = await setup0.connect()
    const record = setup0.connectionStore.get(view.id)
    if (record === undefined) throw new Error("no record")
    const opened = await setup0.open(record, new AbortController().signal)
    const access = opened.connection.access as OAuthAccess
    await access.reject({ en: "The server refused the access.", ja: "断られました" })
    expect(setup0.connectionStore.get(view.id)?.status).toBe("needs-reauth")
    await expect(access.token()).rejects.toThrow("signed in again")
  })

  it("goes on when the provider goes away, and refuses what it cannot do", async () => {
    const setup0 = await setup()
    const { view } = await setup0.connect()
    const waiting = await setup0.authorize({ label: "Other" })
    setup0.stops[0]?.()
    expect(setup0.clients.view("acme")).toMatchObject({ kind: "configured" })
    await expect(setup0.connectionTokens.accessToken(view.id)).rejects.toThrow(
      'the provider "acme" is not registered now',
    )
    const outcome = await setup0.signIn.callback(
      new URLSearchParams({
        state: new URL(waiting.url).searchParams.get("state") ?? "",
        code: "code-9",
      }),
    )
    expect(outcome).toMatchObject({ ok: false, reason: "the provider is not registered now" })
  })
})

describe("OAuth clients", () => {
  it("registers its client when the provider does, and stores what it got", async () => {
    registrations.splice(0)
    const setup0 = await setup({ method: "none", registered: true })
    const { view } = await setup0.connect()
    expect(registrations).toEqual([REDIRECT_URI])
    expect(setup0.connectionStore.client("acme")?.clientId).toBe("id")
    expect(await setup0.vault.clientSecret("acme")).toBeUndefined()
    expect(setup0.clients.view("acme")).toEqual({
      kind: "registered",
      clientId: "id",
      secretSet: false,
      configured: true,
    })
    expect(setup0.endpoint.requests[0]?.form.client_id).toBe("id")
    expect(setup0.endpoint.requests[0]?.form.client_secret).toBeUndefined()
    expect(setup0.endpoint.requests[0]?.headers.authorization).toBeUndefined()
    await expect(
      setup0.panel.configureClient(OWNER, "acme", {
        clientId: "manual",
        clientSecret: { op: "keep" },
      }),
    ).rejects.toThrow("registers its OAuth client itself")
    expect(view.method).toBe("oauth")
  })

  it("registers a client again when the owner asks", async () => {
    registrations.splice(0)
    const setup0 = await setup({ method: "client_secret_post", registered: true })
    await setup0.connect()
    const view = await setup0.clients.register("acme", REDIRECT_URI, new AbortController().signal)
    expect(registrations).toEqual([REDIRECT_URI, REDIRECT_URI])
    expect(view.configured).toBe(true)
    expect(await setup0.vault.clientSecret("acme")).toBe(CLIENT_SECRET)
  })

  it("marks every account of the provider as needing a new sign-in when the client is registered again", async () => {
    registrations.splice(0)
    const setup0 = await setup({ method: "client_secret_post", registered: true })
    const { view } = await setup0.connect()
    expect(setup0.connectionStore.get(view.id)?.status).toBe("active")
    await setup0.clients.register("acme", REDIRECT_URI, new AbortController().signal)
    const record = setup0.connectionStore.get(view.id)
    expect(record?.status).toBe("needs-reauth")
    expect(record?.statusReason).toEqual({
      en: "The OAuth client of Acme was registered again. Sign in to this account again.",
      ja: "Acme の OAuth クライアントを登録し直しました。このアカウントはもう一度サインインしてください。",
    })
    const shown = setup0.panel.snapshot().connections.find((item) => item.id === view.id)
    expect(shown?.status).toBe("needs-reauth")
  })

  it("keeps the first registration from touching any account", async () => {
    registrations.splice(0)
    const setup0 = await setup({ method: "client_secret_post", registered: true })
    const { view } = await setup0.connect()
    expect(registrations).toEqual([REDIRECT_URI])
    expect(setup0.connectionStore.get(view.id)?.status).toBe("active")
  })

  it("refuses to register for a provider that sets its client up by hand", async () => {
    const setup0 = await setup({ method: "client_secret_post" })
    await expect(
      setup0.clients.register("acme", REDIRECT_URI, new AbortController().signal),
    ).rejects.toThrow("sets up its OAuth client by hand")
  })

  for (const method of OAUTH_CLIENT_AUTH_METHODS) {
    it(`sends the client the way "${method}" says, on the code exchange and on the refresh`, async () => {
      const setup0 = await setup({ method })
      await setup0.connectionStore.setClient("acme", { clientId: "id", authMethod: method })
      if (method !== "none") await setup0.vault.writeClientSecret("acme", CLIENT_SECRET)
      const { view } = await setup0.connect()
      const exchange = setup0.endpoint.requests[0]
      if (exchange === undefined) throw new Error("no exchange")
      if (method === "client_secret_basic") {
        expect(exchange.headers.authorization).toBe(`Basic ${btoa(`id:${CLIENT_SECRET}`)}`)
        expect(exchange.form.client_secret).toBeUndefined()
      } else if (method === "client_secret_post") {
        expect(exchange.form.client_secret).toBe(CLIENT_SECRET)
        expect(exchange.headers.authorization).toBeUndefined()
      } else {
        expect(exchange.form.client_id).toBe("id")
        expect(exchange.form.client_secret).toBeUndefined()
        expect(exchange.headers.authorization).toBeUndefined()
      }
      await setup0.connectionTokens.accessToken(view.id)
      const refresh = setup0.endpoint.requests.at(-1)
      if (refresh === undefined) throw new Error("no refresh")
      expect(refresh.form.grant_type).toBe("refresh_token")
      if (method === "client_secret_basic") {
        expect(refresh.headers.authorization).toBe(`Basic ${btoa(`id:${CLIENT_SECRET}`)}`)
      } else if (method === "client_secret_post") {
        expect(refresh.form.client_secret).toBe(CLIENT_SECRET)
      } else {
        expect(refresh.form.client_secret).toBeUndefined()
      }
    })
  }
})
