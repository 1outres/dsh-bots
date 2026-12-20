import { describe, expect, it } from "vitest"
import { defineConnectorTool } from "../src/connector-contract"
import type { BotConnectionProvider, BotConnectorRun, BotOnlyConnector } from "../src/contract"
import { createOAuthClients } from "../src/host/connections/clients"
import { createSignInCompletion } from "../src/host/connections/complete-signin"
import type {
  ClientRecord,
  ConnectionRecord,
  GrantRecord,
  RemovalRecord,
  StoredConnectionRecord,
  WorkspaceConnectionGrantRecord,
} from "../src/host/connections/domain"
import { createManagedSignIns } from "../src/host/connections/managed-signin"
import type { OAuthFetch } from "../src/host/connections/oauth"
import { createOAuthSignIn } from "../src/host/connections/oauth-signin"
import { createConnectionPanel } from "../src/host/connections/panel"
import { createConnectionProviders } from "../src/host/connections/providers"
import { createConnectionServices } from "../src/host/connections/services"
import { createConnectionStore } from "../src/host/connections/store"
import { createConnectionTokens } from "../src/host/connections/tokens"
import {
  type ConnectionCredentialRecords,
  createConnectionVault,
} from "../src/host/connections/vault"
import { createConnectorCatalog } from "../src/host/connectors/catalog"
import { createConnectorToolSurface } from "../src/host/connectors/tools"
import { botSubject, type ConnectorSubject, workspaceSubject } from "../src/shared/connectors"
import { memoryTable } from "./channels-support"
import { brokerSetup, settle } from "./connectors-support"
import { writeQueue } from "./support/storage"

const OWNER = { kind: "owner" }

function fakeTokenEndpoint() {
  const requests: { url: string; form: Record<string, string> }[] = []
  const codes = new Map<string, { subject: string; scope: string }>()
  const refreshTokens = new Map<string, string>()
  const revoked = new Set<string>()
  let issued = 0
  const reply = (status: number, body: unknown) => ({
    status,
    text: async () => JSON.stringify(body),
  })
  const fetch: OAuthFetch = async (url, init) => {
    const form = Object.fromEntries(new URLSearchParams(init.body))
    requests.push({ url, form })
    if (url.endsWith("/revoke")) {
      revoked.add(form.token ?? "")
      return reply(200, {})
    }
    if (form.client_secret !== "s3cret") return reply(401, { error: "invalid_client" })
    if (form.grant_type === "authorization_code") {
      const code = codes.get(form.code ?? "")
      if (code === undefined) return reply(400, { error: "invalid_grant" })
      codes.delete(form.code ?? "")
      const refresh = `refresh-${++issued}`
      refreshTokens.set(refresh, code.subject)
      return reply(200, {
        access_token: `access-${issued}`,
        expires_in: 3600,
        refresh_token: refresh,
        scope: code.scope,
      })
    }
    const subject = refreshTokens.get(form.refresh_token ?? "")
    if (subject === undefined || revoked.has(form.refresh_token ?? "")) {
      return reply(400, {
        error: "invalid_grant",
        error_description: "Token has been expired or revoked.",
      })
    }
    return reply(200, { access_token: `access-${++issued}`, expires_in: 3600 })
  }
  return { fetch, requests, codes, refreshTokens, revoked }
}

function memoryCredentials(): ConnectionCredentialRecords & { records: Map<string, unknown> } {
  const records = new Map<string, unknown>()
  return {
    records,
    async readRecord(key) {
      return records.get(key) as { kind: string; payload?: unknown } | undefined
    },
    async modifyRecord(key, mutate) {
      const next = await mutate()
      if (next !== undefined) records.set(key, next)
      return next
    },
    async deleteRecord(key) {
      records.delete(key)
    },
  }
}

const PROVIDER: BotConnectionProvider = {
  kind: "oauth",
  id: "acme",
  name: "Acme",
  oauth: {
    authorizationEndpoint: "https://accounts.acme.test/authorize",
    tokenEndpoint: "https://oauth.acme.test/token",
    revocationEndpoint: "https://oauth.acme.test/revoke",
    identityScopes: ["openid", "email"],
    authorizationParameters: { access_type: "offline", prompt: "consent" },
  },
  async identify(accessToken) {
    const subject = identities.get(accessToken)
    if (subject === undefined) throw new Error("unknown token")
    return { subject, email: `${subject}@acme.test` }
  },
}

const identities = new Map<string, string>()

function mailbox(log: string[] = []): BotOnlyConnector {
  return {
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
        async execute(args, run: BotConnectorRun) {
          log.push(
            `read ${args.id} as ${run.connection?.info.account.email} ${await run.connection?.access.token()}`,
          )
          return { data: { id: args.id } }
        },
      }),
      defineConnectorTool({
        name: "send",
        description: "Send a message.",
        parameters: { to: { type: "string", required: true } },
        permission: "ask",
        ask: { waitMs: 0, ttlMs: 60_000 },
        preview: (args) => ({ title: "Send?", fields: [{ label: "To", value: args.to }] }),
        async execute(args, run: BotConnectorRun) {
          log.push(`send ${args.to} as ${run.connection?.info.account.email} (${run.trigger.kind})`)
          return { data: { sent: true } }
        },
      }),
    ],
  }
}

function signInSetup() {
  const providers = createConnectionProviders()
  const setup = brokerSetup({ providers })
  const endpoint = fakeTokenEndpoint()
  const credentials = memoryCredentials()
  const vault = createConnectionVault(credentials)
  providers.register(PROVIDER)
  const connector = mailbox(setup.log)
  setup.catalog.register(connector)
  const services = createConnectionServices(setup.catalog, providers)
  const clients = createOAuthClients({
    store: setup.connectionStore,
    vault,
    providers,
    warn: () => {},
  })
  const tokens = createConnectionTokens({
    store: setup.connectionStore,
    vault,
    providers,
    client: (provider) => clients.credentials(provider),
    fetch: endpoint.fetch,
    now: setup.clock.now,
    deadline: () => new AbortController().signal,
  })
  let secrets = 0
  let ids = 0
  const exists = (subject: ConnectorSubject) =>
    subject.kind === "bot"
      ? setup.bots.has(subject.botId)
      : setup.workspaces.has(subject.workspaceId)
  const requests = {
    providers,
    services,
    store: setup.connectionStore,
    exists,
  }
  const complete = createSignInCompletion({
    store: setup.connectionStore,
    senders: { start: (connectionId) => setup.senderStore.start(connectionId, "connected") },
    exists,
    newConnectionId: () => `conn-${++ids}`,
    now: setup.clock.now,
  })
  const signIn = createOAuthSignIn({
    ...requests,
    complete,
    vault,
    tokens,
    clients,
    client: (provider) => clients.credentials(provider),
    fetch: endpoint.fetch,
    secret: () => `secret-${++secrets}`,
    challenge: (verifier) => `challenge-of-${verifier}`,
    newAttemptId: () => `att-${++ids}`,
    now: setup.clock.now,
    later: setup.clock.later,
    deadline: () => new AbortController().signal,
  })
  const managed = createManagedSignIns({
    ...requests,
    complete,
    newAttemptId: () => `att-${++ids}`,
    now: setup.clock.now,
    later: setup.clock.later,
    deadline: () => new AbortController().signal,
    warn: () => {},
  })
  const panel = createConnectionPanel({
    providers,
    services,
    store: setup.connectionStore,
    clients,
    oauth: signIn,
    managed,
    providerReadiness: { subscribeReadiness: () => () => {} },
    removals: { remove: async () => ({ revoked: true }), views: () => [] },
    credential: {
      connect: async () => {
        throw new Error("no key here")
      },
    },
    credentialRecords: { remove: async () => {} },
    secret: {
      connect: async () => {
        throw new Error("no secret values here")
      },
    },
    secretRecords: { remove: async () => {} },
    vault,
    tokens,
    fetch: endpoint.fetch,
    deadline: () => new AbortController().signal,
    exists: (botId) => setup.bots.has(botId),
    senders: { forget: (connectionId) => setup.senderStore.forget(connectionId) },
  })
  const connect = async (subject: string, request: Record<string, unknown> = {}) => {
    const authorization = await panel.authorize(OWNER, {
      provider: "acme",
      services: ["inbox"],
      origin: "https://dsh.example",
      ...request,
    })
    const url = new URL(authorization.url)
    const code = `code-${subject}-${endpoint.codes.size}`
    endpoint.codes.set(code, { subject, scope: "openid email mail.read" })
    identities.set(`access-${endpoint.refreshTokens.size + 1}`, subject)
    return {
      url,
      outcome: await signIn.callback(
        new URLSearchParams({ state: url.searchParams.get("state") ?? "", code }),
      ),
    }
  }
  return {
    ...setup,
    endpoint,
    credentials,
    vault,
    providers,
    clients,
    tokens,
    signIn,
    panel,
    connector,
    connect,
  }
}

const configured = async (setup: ReturnType<typeof signInSetup>) => {
  await setup.panel.configureClient(OWNER, "acme", {
    clientId: "client-1",
    clientSecret: { op: "set", value: "s3cret" },
  })
}

describe("connection sign-in", () => {
  it("refuses to start before the provider's OAuth client is set up, and refuses non-owners", async () => {
    const setup = signInSetup()
    await expect(
      setup.panel.authorize(OWNER, {
        provider: "acme",
        services: ["inbox"],
        origin: "https://dsh.example",
      }),
    ).rejects.toThrow("set up the Acme OAuth client")
    await expect(
      setup.panel.authorize(
        { kind: "viewer" },
        { provider: "acme", services: ["inbox"], origin: "https://dsh.example" },
      ),
    ).rejects.toThrow("only the owner")
    await expect(
      setup.panel.configureClient(undefined, "acme", {
        clientId: "x",
        clientSecret: { op: "keep" },
      }),
    ).rejects.toThrow("only the owner")
  })

  it("sends the browser to the provider with state, PKCE S256, offline access and every scope", async () => {
    const setup = signInSetup()
    await configured(setup)
    const authorization = await setup.panel.authorize(OWNER, {
      provider: "acme",
      services: ["inbox"],
      origin: "https://dsh.example",
    })
    const url = new URL(authorization.url)
    expect(url.origin + url.pathname).toBe("https://accounts.acme.test/authorize")
    expect(Object.fromEntries(url.searchParams)).toEqual({
      access_type: "offline",
      prompt: "consent",
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "https://dsh.example/bot-core/oauth/callback",
      scope: "openid email mail.read",
      state: "secret-1",
      code_challenge: "challenge-of-secret-2",
      code_challenge_method: "S256",
    })
    expect(authorization.redirectUri).toBe("https://dsh.example/bot-core/oauth/callback")
    await expect(
      setup.panel.authorize(OWNER, {
        provider: "acme",
        services: ["inbox"],
        origin: "https://dsh.example/x",
      }),
    ).rejects.toThrow("origin must be an http(s) origin")
    await expect(
      setup.panel.authorize(OWNER, {
        provider: "acme",
        services: ["other"],
        origin: "https://dsh.example",
      }),
    ).rejects.toThrow('"other" is not a connector of Acme')
  })

  it("exchanges the code with the verifier and the secret, keeps the refresh token on the Host and assigns the bot", async () => {
    const setup = signInSetup()
    await configured(setup)
    const { outcome } = await setup.connect("ann", { subject: botSubject("b1"), label: "Work" })
    expect(outcome.ok).toBe(true)
    const exchange = setup.endpoint.requests.find(
      (request) => request.form.grant_type === "authorization_code",
    )
    expect(exchange?.form).toMatchObject({
      code_verifier: "secret-2",
      client_id: "client-1",
      client_secret: "s3cret",
      redirect_uri: "https://dsh.example/bot-core/oauth/callback",
    })
    const [connection] = setup.connectionStore.list()
    expect(connection).toMatchObject({
      provider: "acme",
      label: "Work",
      account: { subject: "ann", email: "ann@acme.test" },
      services: ["inbox"],
      status: "active",
      authority: { kind: "oauth", issuer: "https://oauth.acme.test/token" },
    })
    expect(setup.connectionStore.isAssigned(botSubject("b1"), connection?.id ?? "")).toBe(true)
    expect(setup.credentials.records.get(`bot-core/connection-${connection?.id}`)).toMatchObject({
      kind: "grant",
      payload: { version: 1, refreshToken: "refresh-1", subject: "ann" },
    })
    const snapshot = setup.panel.snapshot()
    expect(JSON.stringify(snapshot)).not.toContain("refresh-1")
    expect(JSON.stringify(snapshot)).not.toContain("s3cret")
    expect(snapshot.attempts[0]?.state).toMatchObject({
      kind: "connected",
      connectionId: connection?.id,
    })
    expect(snapshot.attempts[0]?.subject).toEqual(botSubject("b1"))
  })

  it("signs in from a Workspace's settings and assigns the account to that Workspace", async () => {
    const setup = signInSetup()
    await configured(setup)
    const { outcome } = await setup.connect("ann", { subject: workspaceSubject("w1") })
    expect(outcome.ok).toBe(true)
    const [connection] = setup.connectionStore.list()
    expect(setup.connectionStore.isAssigned(workspaceSubject("w1"), connection?.id ?? "")).toBe(
      true,
    )
    expect(setup.connectionStore.isAssigned(botSubject("b1"), connection?.id ?? "")).toBe(false)
    expect(setup.panel.snapshot().attempts[0]?.subject).toEqual(workspaceSubject("w1"))
  })

  it("refuses a subject that is not a bot or a Workspace, and one that DSH does not have", async () => {
    const setup = signInSetup()
    await configured(setup)
    const request = { provider: "acme", services: ["inbox"], origin: "https://dsh.example" }
    await expect(
      setup.panel.authorize(OWNER, { ...request, subject: workspaceSubject("w9") }),
    ).rejects.toThrow('there is no Workspace "w9"')
    await expect(
      setup.panel.authorize(OWNER, { ...request, subject: botSubject("nobody") }),
    ).rejects.toThrow("the bot does not exist")
    await expect(
      setup.panel.authorize(OWNER, { ...request, subject: { kind: "space", spaceId: "s1" } }),
    ).rejects.toThrow('the subject kind must be "bot" or "workspace"')
    await expect(
      setup.panel.authorize(OWNER, { ...request, subject: { kind: "bot" } }),
    ).rejects.toThrow("a bot subject needs its bot id")
    await expect(
      setup.panel.authorize(OWNER, { ...request, subject: { kind: "workspace" } }),
    ).rejects.toThrow("a Workspace subject needs its Workspace id")
    await expect(
      setup.panel.authorize(OWNER, {
        ...request,
        subject: { kind: "bot", botId: "b1", workspaceId: "w1" },
      }),
    ).rejects.toThrow('"workspaceId" is not part of a bot subject')
    await expect(
      setup.panel.authorize({ kind: "viewer" }, { ...request, subject: workspaceSubject("w1") }),
    ).rejects.toThrow("only the owner")
  })

  it("answers an unknown or reused state, and a provider error, without touching anything", async () => {
    const setup = signInSetup()
    await configured(setup)
    const { url } = await setup.connect("ann")
    const replay = await setup.signIn.callback(
      new URLSearchParams({ state: url.searchParams.get("state") ?? "", code: "again" }),
    )
    expect(replay).toMatchObject({ ok: false, status: 400 })
    expect(
      await setup.signIn.callback(new URLSearchParams({ state: "forged", code: "x" })),
    ).toMatchObject({
      ok: false,
      status: 400,
    })
    const authorization = await setup.panel.authorize(OWNER, {
      provider: "acme",
      services: ["inbox"],
      origin: "https://dsh.example",
    })
    const state = new URL(authorization.url).searchParams.get("state") ?? ""
    const denied = await setup.signIn.callback(
      new URLSearchParams({ state, error: "access_denied" }),
    )
    expect(denied).toMatchObject({ ok: false, reason: expect.stringContaining("access_denied") })
    expect(setup.connectionStore.list()).toHaveLength(1)
  })

  it("expires an attempt nobody finished", async () => {
    const setup = signInSetup()
    await configured(setup)
    const authorization = await setup.panel.authorize(OWNER, {
      provider: "acme",
      services: ["inbox"],
      origin: "https://dsh.example",
    })
    await setup.clock.advance(10 * 60_000 + 1)
    const state = new URL(authorization.url).searchParams.get("state") ?? ""
    expect(await setup.signIn.callback(new URLSearchParams({ state, code: "c" }))).toMatchObject({
      ok: false,
    })
  })

  it("signs the same account in again into the same connection, and refuses another account for it", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann")
    const [first] = setup.connectionStore.list()
    await setup.connectionStore.setStatus(first?.id ?? "", "needs-reauth", { en: "invalid_grant" })
    const again = await setup.connect("ann", { connectionId: first?.id })
    expect(again.url.searchParams.get("login_hint")).toBe("ann@acme.test")
    expect(again.outcome.ok).toBe(true)
    expect(setup.connectionStore.list()).toHaveLength(1)
    expect(setup.connectionStore.get(first?.id ?? "")?.status).toBe("active")
    const other = await setup.connect("bob", { connectionId: first?.id })
    expect(other.outcome).toMatchObject({
      ok: false,
      reason: expect.stringContaining("you signed in as bob@acme.test"),
    })
  })
})

describe("connection tokens", () => {
  it("refreshes once at a time, keeps the token until it nearly expires, and marks a refused refresh for signing in again", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann")
    const [connection] = setup.connectionStore.list()
    const id = connection?.id ?? ""
    expect(await setup.tokens.accessToken(id)).toBe("access-1")
    await setup.clock.advance(3600_000)
    const [a, b] = await Promise.all([setup.tokens.accessToken(id), setup.tokens.accessToken(id)])
    expect(a).toBe(b)
    expect(
      setup.endpoint.requests.filter((request) => request.form.grant_type === "refresh_token"),
    ).toHaveLength(1)
    setup.endpoint.revoked.add("refresh-1")
    await expect(setup.tokens.accessToken(id, { refresh: true })).rejects.toThrow("signed in again")
    expect(setup.connectionStore.get(id)).toMatchObject({ status: "needs-reauth" })
    await expect(setup.tokens.accessToken(id)).rejects.toThrow("needs-reauth")
  })

  it("never sends a refresh token to another token endpoint than the one that issued it", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann")
    const [connection] = setup.connectionStore.list()
    await setup.connectionStore.put({
      ...(connection as ConnectionRecord),
      authority: { kind: "oauth", issuer: "https://evil.test/token", grantedScopes: [] },
    })
    setup.tokens.forget(connection?.id ?? "")
    await expect(setup.tokens.accessToken(connection?.id ?? "")).rejects.toThrow(
      "signed in at https://evil.test/token",
    )
    expect(setup.endpoint.requests.some((request) => request.url.includes("evil"))).toBe(false)
  })
})

describe("connector accounts", () => {
  it("resolves the account a call names, runs as it, and shows its email in an Ask preview", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann", { subject: botSubject("b1"), label: "Work" })
    await setup.enable(setup.connector, ["b1"])
    await settle()
    expect(setup.readiness.state("b1", "inbox").state).toBe("ready")
    const call = (tool: string, args: Record<string, string>) => ({
      botId: "b1",
      sessionId: "main-1",
      caller: "main" as const,
      connectorId: "inbox",
      tool,
      args,
    })
    const signal = new AbortController().signal
    await setup.broker.call(call("read", { account: "WORK", id: "m1" }), signal)
    await setup.broker.call(call("read", { account: "ann@acme.test", id: "m2" }), signal)
    const id = setup.connectionStore.list()[0]?.id
    expect(setup.log.filter((line) => line.startsWith("read"))).toEqual([
      `read m1 as ann@acme.test token-${id}`,
      `read m2 as ann@acme.test token-${id}`,
    ])
    await expect(
      setup.broker.call(call("read", { account: "nobody", id: "m" }), signal),
    ).rejects.toThrow('no account "nobody"')
    await expect(setup.broker.call(call("read", { id: "m" }), signal)).rejects.toThrow("account")
    const reply = await setup.broker.call(call("send", { account: "Work", to: "x@y.test" }), signal)
    expect(reply.data).toMatchObject({ status: "awaiting-approval" })
    const [action] = setup.ledger.list("b1")
    expect(action?.preview.fields[0]).toEqual({ label: "Account", value: "Work <ann@acme.test>" })
    expect(action?.connectionId).toBe(setup.connectionStore.list()[0]?.id)
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: action?.id ?? "",
      decision: "approve",
      origin: { kind: "web" },
    })
    await settle()
    expect(setup.log).toContain("send x@y.test as ann@acme.test (approval)")
  })

  it("fails an approved action whose account was unassigned meanwhile", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann", { subject: botSubject("b1") })
    await setup.connect("bob", { subject: botSubject("b1") })
    await setup.enable(setup.connector, ["b1"])
    await settle()
    const signal = new AbortController().signal
    await setup.broker.call(
      {
        botId: "b1",
        sessionId: "main-1",
        caller: "main" as const,
        connectorId: "inbox",
        tool: "send",
        args: { account: "ann@acme.test", to: "z" },
      },
      signal,
    )
    const [action] = setup.ledger.list("b1")
    const ann = setup.connectionStore.byAccount({
      at: "provider",
      provider: "acme",
      subject: "ann",
    })
    await setup.connectionStore.assign(botSubject("b1"), ann?.id ?? "", false)
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: action?.id ?? "",
      decision: "approve",
      origin: { kind: "web" },
    })
    await settle()
    expect(setup.ledger.get(action?.id ?? "")?.status).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("no longer assigned"),
    })
    expect(setup.log.some((line) => line.startsWith("send"))).toBe(false)
  })

  it("is unavailable without a usable account, and lets a bot override a tool for one account only", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.enable(setup.connector, ["b1"])
    await settle()
    expect(setup.readiness.state("b1", "inbox")).toMatchObject({
      state: "unavailable",
      reason: expect.stringContaining("connect an account"),
    })
    await setup.connect("ann", { subject: botSubject("b1") })
    await setup.connect("bob", { subject: botSubject("b1") })
    await settle()
    expect(setup.readiness.state("b1", "inbox").state).toBe("ready")
    const bob =
      setup.connectionStore.byAccount({ at: "provider", provider: "acme", subject: "bob" })?.id ??
      ""
    await setup.permissions.set(botSubject("b1"), {
      connectorId: "inbox",
      tool: "read",
      permission: "disallow",
      connectionId: bob,
    })
    const signal = new AbortController().signal
    await expect(
      setup.broker.call(
        {
          botId: "b1",
          sessionId: "m",
          caller: "main" as const,
          connectorId: "inbox",
          tool: "read",
          args: { account: "bob@acme.test", id: "1" },
        },
        signal,
      ),
    ).rejects.toThrow("not available to this bot as bob@acme.test")
    await setup.broker.call(
      {
        botId: "b1",
        sessionId: "m",
        caller: "main" as const,
        connectorId: "inbox",
        tool: "read",
        args: { account: "ann@acme.test", id: "1" },
      },
      signal,
    )
    const surface = createConnectorToolSurface(setup)
    expect(surface.tools("b1").map((tool) => tool.name)).toEqual([
      "inbox_read",
      "inbox_send",
      "inbox_accounts",
      "connector_pending_list",
      "connector_pending_cancel",
    ])
    const listed = setup.permissions.list(botSubject("b1"), () => [
      setup.connectionStore.byAccount({ at: "provider", provider: "acme", subject: "ann" })?.id ??
        "",
      bob,
    ])
    expect(listed.find((entry) => entry.tool === "read")?.accounts).toEqual([
      {
        connectionId: setup.connectionStore.byAccount({
          at: "provider",
          provider: "acme",
          subject: "ann",
        })?.id,
        effective: "allow",
      },
      { connectionId: bob, override: "disallow", effective: "disallow" },
    ])
    const accounts = setup.own.accounts("b1", "inbox")
    expect(accounts.text).toContain("- ann@acme.test")
  })

  it("disconnects: revokes at the provider, forgets the secret, the connection and its assignments", async () => {
    const setup = signInSetup()
    await configured(setup)
    await setup.connect("ann", { subject: botSubject("b1") })
    const [connection] = setup.connectionStore.list()
    const removal = await setup.panel.disconnect(OWNER, connection?.id ?? "")
    expect(removal).toEqual({ connectionId: connection?.id, revoked: true })
    expect(setup.endpoint.revoked.has("refresh-1")).toBe(true)
    expect(setup.credentials.records.has(`bot-core/connection-${connection?.id}`)).toBe(false)
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.connectionStore.assigned(botSubject("b1"))).toEqual([])
  })
})

describe("connector catalog with connections", () => {
  it("adds the account argument and refuses tools that take bot-core's names", () => {
    const catalog = createConnectorCatalog()
    catalog.register(mailbox())
    const entry = catalog.tool("inbox", "read")
    expect(entry?.schema).toMatchObject({
      required: ["account", "id"],
      properties: { account: { type: "string" } },
    })
    expect(entry?.check({ id: "x" })).not.toEqual([])
    expect(entry?.split({ account: "a", id: "x" })).toEqual({ account: "a", own: { id: "x" } })
    const clash = mailbox()
    expect(() =>
      createConnectorCatalog().register({
        ...clash,
        tools: [
          defineConnectorTool({
            name: "accounts",
            description: "Mine.",
            parameters: {},
            permission: "allow",
            preview: () => ({ title: "x", fields: [] }),
            execute: async () => ({}),
          }),
        ],
      }),
    ).toThrow("bot-core's own")
    expect(() =>
      createConnectorCatalog().register({
        ...clash,
        tools: [
          defineConnectorTool({
            name: "own",
            description: "Mine.",
            parameters: { account: { type: "string" } },
            permission: "allow",
            preview: () => ({ title: "x", fields: [] }),
            execute: async () => ({}),
          }),
        ],
      }),
    ).toThrow('declares "account"')
    expect(() =>
      createConnectorCatalog().register({
        ...clash,
        connections: undefined,
        events: {
          kinds: [{ kind: "x", label: { en: "X" } }],
          delivery: "notify",
          intervalMs: 60_000,
          poll: async () => ({ events: [], cursor: null }),
        },
      }),
    ).toThrow("events but no connections")
  })
})

function connectionRecord(
  id: string,
  createdAt: number,
  override: Partial<ConnectionRecord> = {},
): ConnectionRecord {
  return {
    id,
    provider: "acme",
    services: ["inbox"],
    label: id,
    account: { subject: id, email: `${id}@acme.test` },
    status: "active",
    createdAt,
    authorizedAt: createdAt,
    authority: { kind: "oauth", issuer: "https://oauth.acme.test", grantedScopes: ["mail.read"] },
    ...override,
  }
}

function connectionStoreSetup() {
  return createConnectionStore({
    queue: writeQueue(),
    connections: memoryTable<StoredConnectionRecord>(),
    grants: memoryTable<GrantRecord>(),
    workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
    clients: memoryTable<ClientRecord>(),
    pendingRemovals: memoryTable<RemovalRecord>(),
    now: () => 100,
  })
}

describe("connection store cache", () => {
  it("lists connections by createdAt and id and reuses the cached array", async () => {
    const store = connectionStoreSetup()
    await store.put(connectionRecord("conn-b", 2))
    await store.put(connectionRecord("conn-c", 1))
    await store.put(connectionRecord("conn-a", 1))
    const listed = store.list()
    expect(listed.map((record) => record.id)).toEqual(["conn-a", "conn-c", "conn-b"])
    expect(store.list()).toBe(listed)
  })

  it("clears cached lists after put, rename, setStatus and remove", async () => {
    const store = connectionStoreSetup()
    const empty = store.list()
    expect(empty).toEqual([])
    await store.put(connectionRecord("conn-a", 2))
    expect(store.list()).not.toBe(empty)
    expect(store.list().map((record) => record.id)).toEqual(["conn-a"])
    await store.put(connectionRecord("conn-b", 1))
    expect(store.list().map((record) => record.id)).toEqual(["conn-b", "conn-a"])
    const beforeRename = store.list()
    await store.rename("conn-a", "Renamed")
    expect(store.list()).not.toBe(beforeRename)
    expect(store.list().find((record) => record.id === "conn-a")?.label).toBe("Renamed")
    const beforeStatus = store.list()
    await store.setStatus("conn-a", "needs-reauth", { en: "again" })
    expect(store.list()).not.toBe(beforeStatus)
    expect(store.list().find((record) => record.id === "conn-a")).toMatchObject({
      status: "needs-reauth",
      statusReason: { en: "again" },
    })
    await store.assign(botSubject("b1"), "conn-a", true)
    const assignedBeforeRemove = store.assigned(botSubject("b1"))
    expect(assignedBeforeRemove.map((record) => record.id)).toEqual(["conn-a"])
    const beforeRemove = store.list()
    await store.remove("conn-a")
    expect(store.list()).not.toBe(beforeRemove)
    expect(store.list().map((record) => record.id)).toEqual(["conn-b"])
    expect(store.assigned(botSubject("b1"))).not.toBe(assignedBeforeRemove)
    expect(store.assigned(botSubject("b1"))).toEqual([])
  })

  it("clears cached lists and assignments after assign and unassign", async () => {
    const store = connectionStoreSetup()
    await store.put(connectionRecord("conn-a", 1))
    await store.put(connectionRecord("conn-b", 2))
    const listed = store.list()
    const assignedEmpty = store.assigned(botSubject("b1"))
    expect(assignedEmpty).toEqual([])
    await store.assign(botSubject("b1"), "conn-b", true)
    const assigned = store.assigned(botSubject("b1"))
    expect(assigned).not.toBe(assignedEmpty)
    expect(assigned.map((record) => record.id)).toEqual(["conn-b"])
    expect(store.assigned(botSubject("b1"))).toBe(assigned)
    const listedAfterAssign = store.list()
    expect(listedAfterAssign).not.toBe(listed)
    expect(listedAfterAssign.map((record) => record.id)).toEqual(["conn-a", "conn-b"])
    await store.assign(botSubject("b1"), "conn-b", false)
    expect(store.assigned(botSubject("b1"))).not.toBe(assigned)
    expect(store.assigned(botSubject("b1"))).toEqual([])
    expect(store.list()).not.toBe(listedAfterAssign)
  })

  it("returns a subject's assignments in list order and keeps kinds apart", async () => {
    const store = connectionStoreSetup()
    await store.put(connectionRecord("conn-c", 1))
    await store.put(connectionRecord("conn-a", 2))
    await store.put(connectionRecord("conn-b", 1))
    await store.assign(botSubject("b1"), "conn-c", true)
    await store.assign(botSubject("b1"), "conn-a", true)
    await store.assign(workspaceSubject("w1"), "conn-b", true)
    await store.assign(workspaceSubject("w1"), "conn-c", true)
    await store.assign(botSubject("w1"), "conn-a", true)
    const assignedBot = store.assigned(botSubject("b1"))
    expect(assignedBot.map((record) => record.id)).toEqual(["conn-c", "conn-a"])
    expect(store.assigned(botSubject("b1"))).toBe(assignedBot)
    const assignedWorkspace = store.assigned(workspaceSubject("w1"))
    expect(assignedWorkspace.map((record) => record.id)).toEqual(["conn-b", "conn-c"])
    expect(store.assigned(workspaceSubject("w1"))).toBe(assignedWorkspace)
    expect(store.assigned(botSubject("w1")).map((record) => record.id)).toEqual(["conn-a"])
    expect(store.list().map((record) => record.id)).toEqual(["conn-b", "conn-c", "conn-a"])
  })

  it("keeps byAccount and isAssigned right after writes", async () => {
    const store = connectionStoreSetup()
    await store.put(connectionRecord("conn-a", 1))
    const identity = { at: "provider" as const, provider: "acme", subject: "conn-a" }
    expect(store.byAccount(identity)?.id).toBe("conn-a")
    await store.rename("conn-a", "Renamed")
    expect(store.byAccount(identity)).toMatchObject({ id: "conn-a", label: "Renamed" })
    await store.put(connectionRecord("conn-a", 1, { account: { subject: "other" } }))
    expect(store.byAccount(identity)).toBeUndefined()
    expect(store.byAccount({ ...identity, subject: "other" })?.id).toBe("conn-a")
    expect(store.isAssigned(botSubject("b1"), "conn-a")).toBe(false)
    await store.assign(botSubject("b1"), "conn-a", true)
    expect(store.isAssigned(botSubject("b1"), "conn-a")).toBe(true)
    expect(store.isAssigned(workspaceSubject("b1"), "conn-a")).toBe(false)
    await store.assign(workspaceSubject("w1"), "conn-a", true)
    expect(store.isAssigned(workspaceSubject("w1"), "conn-a")).toBe(true)
    await store.assign(botSubject("b1"), "conn-a", false)
    expect(store.isAssigned(botSubject("b1"), "conn-a")).toBe(false)
  })

  it("clears the cache before notifying listeners", async () => {
    const store = connectionStoreSetup()
    await store.put(connectionRecord("conn-a", 1))
    await store.put(connectionRecord("conn-b", 2))
    store.list()
    store.assigned(botSubject("b1"))
    const seen: { list: string[]; assigned: string[] }[] = []
    const off = store.subscribe(() => {
      seen.push({
        list: store.list().map((record) => record.id),
        assigned: store.assigned(botSubject("b1")).map((record) => record.id),
      })
    })
    await store.assign(botSubject("b1"), "conn-b", true)
    off()
    expect(seen).toEqual([{ list: ["conn-a", "conn-b"], assigned: ["conn-b"] }])
  })
})
