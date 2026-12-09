import { afterEach, describe, expect, it, vi } from "vitest"
import type {
  BotConnectionProvider,
  BotConnector,
  BotCredentialConnectionProvider,
  CredentialHttp,
  CredentialHttpScheme,
  CredentialRequest,
} from "../src/contract"
import { createConnectorAccounts } from "../src/host/connections/accounts"
import { createCredentialHttp } from "../src/host/connections/credential-http"
import { consentProblem, normalizeServer } from "../src/host/connections/credential-server"
import { createCredentialSignIn } from "../src/host/connections/credential-signin"
import { providerProblem } from "../src/host/connections/providers"
import { createConnectionServices } from "../src/host/connections/services"
import { createConnectorCatalog } from "../src/host/connectors/catalog"
import { descriptorOf } from "../src/host/connectors/panel"
import { botSubject, workspaceSubject } from "../src/shared/connectors"
import { SecretBytes } from "../src/vault-contract"
import { connectionsSetup, OWNER } from "./connections-support"
import { settle } from "./connectors-support"
import {
  ANN,
  connectedView,
  credentialSetup,
  fakeKeyServer,
  fakeNotesProvider,
  listCall,
  notesConnector,
} from "./credential-support"
import { fakeBridge } from "./managed-support"

const KEY = "key-ann1"
const encoder = new TextEncoder()
const secretOf = (value: string) => SecretBytes.from(encoder.encode(value))

const notesProvider = () => fakeNotesProvider().provider as BotCredentialConnectionProvider<unknown>

const withProvider = (change: Record<string, unknown>) =>
  ({ ...notesProvider(), ...change }) as unknown as BotConnectionProvider

const google: BotConnectionProvider = {
  kind: "oauth",
  id: "google",
  name: "Google",
  oauth: {
    authorizationEndpoint: "https://accounts.example/auth",
    tokenEndpoint: "https://accounts.example/token",
    identityScopes: ["openid"],
  },
  async identify() {
    return { subject: "1" }
  },
}

const keyOf = (connectionId: string) => `bot-core/credential-${connectionId}`

afterEach(() => {
  vi.restoreAllMocks()
})

function secretsMade() {
  const from = vi.spyOn(SecretBytes, "from")
  return {
    count: () => from.mock.results.length,
    allWiped: () =>
      from.mock.results.every(
        (result) => result.type === "return" && (result.value as SecretBytes).spent,
      ),
  }
}

const COULD_NOT_CHECK = {
  connected: false,
  reason: {
    en: "Notes could not check the key.",
    ja: "Notes はキーを確かめられませんでした。",
  },
}

function withoutPattern() {
  const notes = fakeNotesProvider().provider as BotCredentialConnectionProvider<unknown>
  const { connector } = notesConnector([])
  return connectionsSetup({
    providers: [
      {
        ...notes,
        fields: notes.fields.map(({ pattern: _, ...field }) => field),
      } as BotConnectionProvider,
    ],
    connectors: [connector],
    fetch: async () => {
      throw new Error("no OAuth here")
    },
  })
}

describe("credential providers at registration", () => {
  it("take the connectors their accounts are for", () => {
    expect(providerProblem(withProvider({ services: ["later"] }))).toBeUndefined()
    expect(providerProblem(withProvider({ services: "later" }))).toBe(
      'provider "notes": services must be a list of connector ids',
    )
    expect(providerProblem(withProvider({ services: ["Later"] }))).toBe(
      'provider "notes": the service "Later" is not a connector id',
    )
    expect(providerProblem(withProvider({ services: ["a", "a"] }))).toBe(
      'provider "notes" names the service "a" twice',
    )
    expect(providerProblem(withProvider({ services: ["connector"] }))).toBe(
      `provider "notes": the service "connector" is bot-core's own connector id`,
    )
  })

  it("accept a well formed provider", () => {
    expect(providerProblem(notesProvider())).toBeUndefined()
  })

  it("refuse a provider whose declaration does not hold", () => {
    const [secret, text] = notesProvider().fields
    const cases: [Record<string, unknown>, string][] = [
      [{ verify: undefined }, 'provider "notes" has no verify'],
      [{ open: undefined }, 'provider "notes" has no open'],
      [
        { server: { example: "https://x.example" } },
        'provider "notes": server is neither asked nor fixed',
      ],
      [
        { server: { kind: "asked", label: { en: "URL" } } },
        'provider "notes" has no server example',
      ],
      [{ fields: [] }, 'provider "notes" has 1 to 8 fields'],
      [
        { fields: Array.from({ length: 9 }, (_, at) => ({ ...secret, key: `k${at}` })) },
        "1 to 8 fields",
      ],
      [{ fields: [{ ...secret, key: "Api" }] }, "a field key that is not"],
      [{ fields: [secret, secret] }, 'has the field "api-key" twice'],
      [
        { fields: [secret, { ...text, kind: "number" }] },
        'the field "workspace" has a kind that is not secret or text',
      ],
      [{ fields: [{ ...secret, label: {} }] }, 'the field "api-key" has no English label'],
      [
        { fields: [{ ...secret, maxLength: 0 }] },
        'the field "api-key" has a maxLength that is not 1 to 4096',
      ],
      [{ fields: [{ ...secret, maxLength: 4097 }] }, "not 1 to 4096"],
      [
        { fields: [{ ...secret, pattern: "(" }] },
        'the field "api-key" has a pattern that is not a regular expression',
      ],
      [
        { fields: [secret, { ...text, required: "yes" }] },
        'the field "workspace" does not say if it is required',
      ],
      [{ fields: [text] }, 'provider "notes" has no secret field'],
      [
        { http: { secret: "workspace", authorization: { kind: "bearer" }, rejected: [401] } },
        "http.secret is not one of its secret fields",
      ],
      [
        { http: { secret: "api-key", authorization: { kind: "basic" }, rejected: [401] } },
        "http.authorization is not bearer or a header",
      ],
      [
        {
          http: {
            secret: "api-key",
            authorization: { kind: "header", name: "x key" },
            rejected: [401],
          },
        },
        "http.authorization names a header that cannot carry the key",
      ],
      [
        {
          http: {
            secret: "api-key",
            authorization: { kind: "header", name: "Cookie" },
            rejected: [401],
          },
        },
        "cannot carry the key",
      ],
      [
        { http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [302] } },
        "http.rejected must be HTTP statuses from 400 to 599",
      ],
      [
        { http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [401.5] } },
        "from 400 to 599",
      ],
      [
        { kind: "other" },
        'provider "notes" has a kind that is not oauth, managed, credential or secret',
      ],
    ]
    for (const [change, problem] of cases) {
      expect(providerProblem(withProvider(change))).toContain(problem)
    }
  })

  it("check a connector's credential connections", () => {
    const { connector } = notesConnector([])
    expect(() => createConnectorCatalog().register(connector)).not.toThrow()
    expect(() =>
      createConnectorCatalog().register({
        ...connector,
        connections: { kind: "credential", provider: "notes", scopes: ["x"] } as never,
      }),
    ).toThrow("has credential connections with scopes (only OAuth has scopes)")
    expect(() =>
      createConnectorCatalog().register({
        ...connector,
        connections: { provider: "notes" } as never,
      }),
    ).toThrow("kind is not oauth, managed, credential or secret")
  })

  it("describe a credential connector to the browser as one", () => {
    const { connector } = notesConnector([])
    const catalog = createConnectorCatalog()
    catalog.register(connector)
    const registered = catalog.get("notes")
    if (registered === undefined) throw new Error("not registered")
    expect(descriptorOf(registered, "bot").connections).toEqual({
      kind: "credential",
      provider: "notes",
    })
  })

  it("make a connector of another kind unavailable with a reason", async () => {
    const setup = await credentialSetup()
    const managedKind: BotConnector<unknown, unknown> = {
      ...setup.tool.connector,
      id: "nwrong",
      connections: { kind: "managed", provider: "notes" },
    }
    setup.catalog.register(managedKind)
    expect(setup.accounts.problem(botSubject("b1"), managedKind)).toBe(
      "Notes uses managed accounts, but Notes is a credential provider",
    )
  })
})

describe("the server URL of a credential connection", () => {
  it("is made into one form", () => {
    expect(normalizeServer("https://Wiki.Example.com/")).toBe("https://wiki.example.com")
    expect(normalizeServer(" https://wiki.example.com/outline/ ")).toBe(
      "https://wiki.example.com/outline",
    )
    expect(normalizeServer("https://bücher.example")).toBe("https://xn--bcher-kva.example")
    expect(normalizeServer("http://10.0.0.5:3000")).toBe("http://10.0.0.5:3000")
  })

  it("refuses what is not a plain http(s) server", () => {
    const cases: [unknown, string][] = [
      [1, "the server URL must be text"],
      ["wiki.example.com", "the server URL is not a URL"],
      ["ftp://wiki.example.com", "the server URL must be an https or http URL"],
      ["https://ann:pw@wiki.example.com", "the server URL must not hold a user name or a password"],
      ["https://wiki.example.com/?team=1", "the server URL must not hold a query or a fragment"],
      ["https://wiki.example.com/#top", "the server URL must not hold a query or a fragment"],
      [
        `https://wiki.example.com/${"a".repeat(2048)}`,
        "the server URL is longer than 2048 characters",
      ],
    ]
    for (const [input, problem] of cases) expect(() => normalizeServer(input)).toThrow(problem)
  })

  it("asks for consent before a key goes over http", () => {
    expect(consentProblem("http://wiki.lan", undefined)).toBe(
      "an http URL sends the key without encryption; agree to it before you connect",
    )
    expect(consentProblem("http://wiki.lan", true)).toBeUndefined()
    expect(consentProblem("http://wiki.lan", "yes")).toBe("plainHttp must be true")
    expect(consentProblem("https://wiki.example.com", undefined)).toBeUndefined()
    expect(consentProblem("https://wiki.example.com", true)).toBe(
      "plainHttp is only for an http URL",
    )
  })
})

describe("connecting a credential account", () => {
  it("checks the key once, stores the secret apart from the record, and keeps it out of every view", async () => {
    const setup = await credentialSetup()
    await expect(
      setup.panel.connectCredential({ kind: "viewer" }, { provider: "notes" }),
    ).rejects.toThrow("only the owner")
    const view = await setup.connect({ values: { "api-key": KEY, workspace: "docs" } })
    const host = `127.0.0.1:${setup.server.port}`
    expect(view).toMatchObject({
      method: "credential",
      provider: "notes",
      server: setup.server.url,
      parameters: { workspace: "docs" },
      label: `Ann (${host})`,
      account: { subject: "t1:u1", email: "ann@notes.test", displayName: "Ann" },
      status: "active",
      services: ["notes"],
      bots: ["b1"],
    })
    const [record] = setup.connectionStore.list()
    expect(record?.authority).toEqual({
      kind: "credential",
      server: setup.server.url,
      parameters: { workspace: "docs" },
    })
    expect(setup.credentials.records.get(keyOf(view.id))).toEqual({
      kind: "grant",
      payload: { version: 1, secrets: { "api-key": KEY } },
    })
    expect(setup.credentials.records.size).toBe(1)
    expect(setup.senderStore.policy(view.id)).toMatchObject({ unknown: "ask" })
    expect(setup.server.seen.map((request) => [request.method, request.path])).toEqual([
      ["POST", "/wiki/api/auth.info"],
    ])
    expect(setup.server.authorizations()).toEqual([`Bearer ${KEY}`])
    expect(setup.notes.log).toEqual([`verify ${setup.server.url} {"workspace":"docs"}`])
    const snapshot = setup.panel.snapshot()
    expect(snapshot.providers[0]?.method).toEqual({
      kind: "credential",
      server: {
        kind: "asked",
        label: { en: "Notes URL", ja: "Notes の URL" },
        example: "https://notes.example.com",
      },
      fields: notesProvider().fields,
    })
    expect(snapshot.connections[0]).toMatchObject({
      method: "credential",
      server: setup.server.url,
    })
    expect(JSON.stringify([snapshot, view, setup.log])).not.toContain(KEY)
  })

  it("assigns a key entered in a Workspace's settings to that Workspace", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect({ subject: workspaceSubject("w1") })
    expect(setup.connectionStore.isAssigned(workspaceSubject("w1"), view.id)).toBe(true)
    expect(setup.connectionStore.isAssigned(botSubject("b1"), view.id)).toBe(false)
  })

  it("connects an account for a connector that is not registered yet", async () => {
    const notes = fakeNotesProvider()
    const setup = connectionsSetup({
      providers: [{ ...notes.provider, services: ["later"] } as BotConnectionProvider],
      connectors: [],
      fetch: async () => {
        throw new Error("no OAuth here")
      },
    })
    const server = await fakeKeyServer({ base: "/wiki" })
    server.keys.set("key-ann1", ANN)
    const view = connectedView(
      await setup.panel.connectCredential(OWNER, {
        provider: "notes",
        services: ["later"],
        server: server.url,
        values: { "api-key": "key-ann1" },
        plainHttp: true,
        subject: botSubject("b1"),
      }),
    )
    expect(view.services).toEqual(["later"])
    const { connector } = notesConnector([])
    setup.catalog.register({ ...connector, id: "later", name: "Later" } as BotConnector<
      unknown,
      unknown
    >)
    const later = setup.catalog.get("later")
    if (later === undefined) throw new Error("no later connector")
    expect(setup.accounts.usable(botSubject("b1"), later).map((record) => record.id)).toEqual([
      view.id,
    ])
  })

  it("refuses a request that does not fit the provider, naming keys but never values", async () => {
    const setup = await credentialSetup()
    setup.providers.register(google)
    setup.providers.register(fakeBridge().provider)
    const cases: [Record<string, unknown>, string][] = [
      [
        { provider: "google" },
        "Google does not connect with a key; it signs in with OAuth: use authorize",
      ],
      [
        { provider: "proton" },
        "Proton Mail does not connect with a key; it signs in with its own steps: use begin",
      ],
      [{ services: ["mail"] }, '"mail" is not a connector of Notes'],
      [{ server: undefined }, '"server" is required to connect a new account'],
      [{ values: "key" }, "the values must be an object"],
      [{ values: { "api-key": KEY, token: "x" } }, '"token" is not a field of Notes'],
      [{ values: {} }, 'the field "API key" is required'],
      [{ values: { "api-key": 7 } }, 'the field "API key" must be text'],
      [
        { values: { "api-key": `key-${"a".repeat(40)}` } },
        'the field "API key" is longer than 40 characters',
      ],
      [{ values: { "api-key": "KEY-SECRET9" } }, 'the field "API key" does not match its pattern'],
      [
        { values: { "api-key": KEY, workspace: "w".repeat(21) } },
        'the field "Workspace" is longer than 20 characters',
      ],
      [{ values: { "api-key": "key-ünï" } }, 'the field "API key"'],
      [{ plainHttp: undefined }, "an http URL sends the key without encryption"],
      [{ plainHttp: "yes" }, "plainHttp must be true"],
      [{ server: "https://notes.example.com" }, "plainHttp is only for an http URL"],
      [
        { server: "https://ann:pw@notes.example.com", plainHttp: undefined },
        "must not hold a user name",
      ],
      [{ extra: 1 }, '"extra" is not part of a sign-in request'],
    ]
    const errors: string[] = []
    for (const [change, problem] of cases) {
      const failed = await setup.connect(change).then(
        () => "connected",
        (error: Error) => error.message,
      )
      errors.push(failed)
      expect(failed).toContain(problem)
    }
    expect(JSON.stringify(errors)).not.toContain("KEY-SECRET9")
    expect(setup.server.seen).toEqual([])
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.credentials.records.size).toBe(0)
    await expect(
      setup.panel.authorize(OWNER, {
        provider: "notes",
        services: ["notes"],
        origin: "https://dsh.example",
      }),
    ).rejects.toThrow(
      "Notes does not sign in with OAuth; it connects with a key: use connectCredential",
    )
    await expect(
      setup.panel.begin(OWNER, { provider: "notes", services: ["notes"] }),
    ).rejects.toThrow(
      "Notes does not sign in with its own steps; it connects with a key: use connectCredential",
    )
    await expect(
      setup.panel.configureClient(OWNER, "notes", {
        clientId: "x",
        clientSecret: { op: "keep" },
      }),
    ).rejects.toThrow("does not sign in with OAuth")
  })

  it("wipes every secret it made, whether the key is taken or not", async () => {
    const setup = await credentialSetup()
    const made = secretsMade()
    await setup.connect()
    await setup.attempt({ values: { "api-key": "key-nobody" } })
    setup.notes.answerVerify(async () => {
      throw new Error("broken")
    })
    await setup.attempt()
    expect(made.count()).toBeGreaterThan(0)
    expect(made.allWiped()).toBe(true)
  })

  it("releases the send port of the key check when the check ends", async () => {
    const setup = await credentialSetup()
    let kept: CredentialHttp | undefined
    setup.notes.answerVerify(async (check) => {
      kept = check.http
      return { ok: true, account: { subject: "t1:u1" } }
    })
    await setup.connect()
    if (kept === undefined) throw new Error("the provider kept no send port")
    await expect(
      kept.request({
        method: "POST",
        path: "/api/auth.info",
        maxResponseBytes: 100,
        timeoutMs: 1000,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/^this connection was released$/)
  })

  it("shows the provider's reason in both languages when it refuses the key, and writes nothing", async () => {
    const setup = await credentialSetup()
    expect(await setup.attempt({ values: { "api-key": "key-nobody" } })).toEqual({
      connected: false,
      reason: { en: "Notes refused the key", ja: "Notes がキーを断りました" },
    })
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.credentials.records.size).toBe(0)
    expect(setup.senderStore.policy("conn-1")).toBeUndefined()
  })

  it("hides the provider's own error and keeps it in the log", async () => {
    const setup = await credentialSetup()
    setup.notes.answerVerify(async () => {
      throw new Error("the service said: bad team")
    })
    expect(await setup.attempt()).toEqual(COULD_NOT_CHECK)
    expect(setup.log.some((line) => line.includes("the service said: bad team"))).toBe(true)
    expect(setup.connectionStore.list()).toEqual([])
    expect(JSON.stringify(setup.log)).not.toContain(KEY)
  })

  it("refuses an answer that the provider got wrong instead of hiding it", async () => {
    const setup = await credentialSetup()
    setup.notes.answerVerify(async () => ({ ok: true, account: { subject: "" } }))
    await expect(setup.attempt()).rejects.toThrow(/an account without a subject/)
    setup.notes.answerVerify(async () => ({ ok: false, reason: { en: " " } }))
    await expect(setup.attempt()).rejects.toThrow(/a reason without English/)
    expect(setup.connectionStore.list()).toEqual([])
    expect(JSON.stringify(setup.log)).not.toContain(KEY)
  })

  it("refuses a secret that a header cannot carry", async () => {
    const setup = withoutPattern()
    const server = await fakeKeyServer()
    await expect(
      setup.panel.connectCredential(OWNER, {
        provider: "notes",
        services: ["notes"],
        server: server.url,
        values: { "api-key": "kéy" },
        plainHttp: true,
      }),
    ).rejects.toThrow(/^the field "API key" must be plain ASCII text$/)
    expect(server.seen).toEqual([])
  })

  it("gives up when the provider does not answer in time, and stops its requests", async () => {
    const setup = await credentialSetup()
    const made = secretsMade()
    let asked: Promise<unknown> | undefined
    setup.notes.answerVerify((check) => {
      asked = check.http.request({
        method: "POST",
        path: "/slow",
        maxResponseBytes: 100,
        timeoutMs: 100_000,
        signal: new AbortController().signal,
      })
      return new Promise(() => {})
    })
    const deadline = new AbortController()
    const warnings: string[] = []
    const signIn = createCredentialSignIn({
      providers: setup.providers,
      services: createConnectionServices(setup.catalog, setup.providers),
      store: setup.connectionStore,
      exists: () => true,
      complete: async () => {
        throw new Error("not reached")
      },
      records: setup.credentialRecords,
      fetch: (url, init) => fetch(url, init),
      deadline: (ms) => (ms === 30_000 ? deadline.signal : AbortSignal.timeout(ms)),
      warn: (message) => warnings.push(message),
    })
    const connecting = signIn.connect({
      provider: "notes",
      services: ["notes"],
      server: setup.server.url,
      values: { "api-key": KEY },
      plainHttp: true,
    })
    await expect.poll(() => setup.server.seen.length).toBe(1)
    deadline.abort()
    expect(await connecting).toEqual(COULD_NOT_CHECK)
    expect(warnings).toEqual([
      "bot-core: Notes could not check a key: Notes did not check the key in time",
    ])
    await expect(asked).rejects.toThrow(/^this connection was released$/)
    expect(made.allWiped()).toBe(true)
  })

  it("reads only the values that were sent, not names that every object has", async () => {
    const notes = fakeNotesProvider().provider as BotCredentialConnectionProvider<unknown>
    const { connector } = notesConnector([])
    const setup = connectionsSetup({
      providers: [
        {
          ...notes,
          fields: [
            ...notes.fields,
            {
              key: "constructor",
              kind: "text",
              label: { en: "Team" },
              required: true,
              maxLength: 20,
            },
          ],
        } as BotConnectionProvider,
      ],
      connectors: [connector],
      fetch: async () => {
        throw new Error("no OAuth here")
      },
    })
    const server = await fakeKeyServer()
    await expect(
      setup.panel.connectCredential(OWNER, {
        provider: "notes",
        services: ["notes"],
        server: server.url,
        values: { "api-key": KEY },
        plainHttp: true,
      }),
    ).rejects.toThrow('the field "Team" is required')
    expect(server.seen).toEqual([])
  })

  it("removes the stored key when a new connection cannot be stored", async () => {
    const setup = await credentialSetup()
    const start = setup.senderStore.start
    setup.senderStore.start = async () => {
      throw new Error("the sender store is full")
    }
    await expect(setup.connect()).rejects.toThrow("the sender store is full")
    expect(setup.credentials.records.size).toBe(0)
    expect(setup.connectionStore.list()).toEqual([])
    setup.senderStore.start = start
    const put = setup.connectionStore.put
    setup.connectionStore.put = async () => {
      throw new Error("the disk is full")
    }
    await expect(setup.connect()).rejects.toThrow("the disk is full")
    expect(setup.credentials.records.size).toBe(0)
    setup.connectionStore.put = put
    await setup.connect()
    expect(setup.credentials.records.size).toBe(1)
  })

  it("keeps two servers apart even when the same subject is on both", async () => {
    const setup = await credentialSetup()
    const other = await fakeKeyServer()
    other.keys.set("key-ann9", ANN)
    const first = await setup.connect()
    const second = await setup.connect({ server: other.url, values: { "api-key": "key-ann9" } })
    expect(second.id).not.toBe(first.id)
    expect(setup.connectionStore.list().map((record) => record.account.subject)).toEqual([
      "t1:u1",
      "t1:u1",
    ])
    expect(setup.credentials.records.get(keyOf(first.id))).toMatchObject({
      payload: { secrets: { "api-key": KEY } },
    })
    expect(setup.credentials.records.get(keyOf(second.id))).toMatchObject({
      payload: { secrets: { "api-key": "key-ann9" } },
    })
    const again = await setup.connect({ values: { "api-key": KEY } })
    expect(again.id).toBe(first.id)
    expect(setup.connectionStore.list()).toHaveLength(2)
  })

  it("names the accounts when an email names several of them", async () => {
    const setup = await credentialSetup()
    const other = await fakeKeyServer()
    other.keys.set("key-ann9", ANN)
    const first = await setup.connect()
    const second = await setup.connect({ server: other.url, values: { "api-key": "key-ann9" } })
    const connector = setup.tool.connector
    const byEmail = setup.accounts.resolve(botSubject("b1"), connector, "ann@notes.test")
    expect(byEmail).toEqual({
      ok: false,
      reason: `"ann@notes.test" is the email of several accounts, so it cannot choose one; use the name: ${first.label}, ${second.label}`,
    })
    expect(setup.accounts.resolve(botSubject("b1"), connector, second.label)).toMatchObject({
      ok: true,
      connection: { id: second.id },
    })
  })
})

describe("entering the key of a credential connection again", () => {
  it("keeps the server, the name and the services, and checks the account", async () => {
    const setup = await credentialSetup()
    const first = await setup.connect({ label: "Work wiki" })
    await setup.connectionStore.setStatus(first.id, "needs-reauth", {
      en: "Notes did not accept the key (HTTP 401)",
    })
    setup.server.keys.set("key-ann2", ANN)
    setup.server.keys.set("key-bob1", { team: "t1", id: "u2", name: "Bob" })
    const again = (values: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      setup.panel.connectCredential(OWNER, {
        provider: "notes",
        connectionId: first.id,
        values,
        plainHttp: true,
        ...extra,
      })
    await expect(again({ "api-key": "key-ann2" }, { server: setup.server.url })).rejects.toThrow(
      '"server" is not part of a key re-entry',
    )
    await expect(again({ "api-key": "key-ann2" }, { services: ["notes"] })).rejects.toThrow(
      '"services" is not part of a sign-in again',
    )
    await expect(again({ "api-key": "key-ann2" }, { plainHttp: undefined })).rejects.toThrow(
      "an http URL sends the key without encryption",
    )
    expect(await again({ "api-key": "key-bob1" })).toEqual({
      connected: false,
      reason: {
        en: "This key is for t1:u2, but this connection is ann@notes.test (t1:u1).",
        ja: "このキーは t1:u2 のものです。この接続は ann@notes.test (t1:u1) です。",
      },
    })
    expect(await again({ "api-key": "key-wrong" })).toMatchObject({
      connected: false,
      reason: { en: "Notes refused the key" },
    })
    expect(setup.connectionStore.get(first.id)).toMatchObject({
      status: "needs-reauth",
      statusReason: { en: "Notes did not accept the key (HTTP 401)" },
    })
    expect(setup.credentials.records.get(keyOf(first.id))).toMatchObject({
      payload: { secrets: { "api-key": KEY } },
    })
    const before = setup.connectionStore.get(first.id)
    const done = connectedView(await again({ "api-key": "key-ann2" }))
    expect(done).toMatchObject({
      id: first.id,
      label: "Work wiki",
      server: setup.server.url,
      services: ["notes"],
      status: "active",
    })
    expect(done).not.toHaveProperty("statusReason")
    expect(done.authorizedAt).toBeGreaterThan(before?.authorizedAt ?? Number.POSITIVE_INFINITY)
    expect(setup.credentials.records.get(keyOf(first.id))).toMatchObject({
      payload: { secrets: { "api-key": "key-ann2" } },
    })
    expect(setup.notes.log.every((line) => line.startsWith(`verify ${setup.server.url} `))).toBe(
      true,
    )
  })

  it("leaves an active connection active when a wrong key is tried", async () => {
    const setup = await credentialSetup()
    const first = await setup.connect()
    expect(
      await setup.panel.connectCredential(OWNER, {
        provider: "notes",
        connectionId: first.id,
        values: { "api-key": "key-wrong" },
        plainHttp: true,
      }),
    ).toMatchObject({ connected: false })
    expect(setup.connectionStore.get(first.id)?.status).toBe("active")
  })
})

describe("a credential connection in use", () => {
  it("opens the provider's access for each run with the key, and refuses it after the run", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.enable(setup.tool.connector, ["b1"])
    await settle()
    const signal = new AbortController().signal
    const reply = await setup.broker.call(listCall({ account: view.label }), signal)
    expect(setup.lists).toEqual([`list 200 at ${setup.server.url}`])
    expect(JSON.stringify([reply, setup.log, setup.panel.snapshot()])).not.toContain(KEY)
    expect(setup.notes.log).toContain(`open ${view.id} ${setup.server.url}`)
    expect(setup.server.seen.at(-1)).toMatchObject({ path: "/wiki/api/documents.list" })
    expect(setup.server.authorizations().at(-1)).toBe(`Bearer ${KEY}`)
    const kept = setup.tool.kept()
    if (kept === undefined) throw new Error("the tool kept no access")
    await expect(
      kept.request({
        method: "GET",
        path: "/api/auth.info",
        maxResponseBytes: 100,
        timeoutMs: 1000,
        signal,
      }),
    ).rejects.toThrow("this connection was released")
  })

  it("wipes the stored key it read, after a run and when the account cannot be opened", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.enable(setup.tool.connector, ["b1"])
    await settle()
    const made = secretsMade()
    const signal = new AbortController().signal
    await setup.broker.call(listCall({ account: view.label }), signal)
    expect(made.count()).toBeGreaterThan(0)
    expect(made.allWiped()).toBe(true)
    const record = setup.connectionStore.get(view.id)
    if (record === undefined) throw new Error("no record")
    await setup.connectionStore.put({
      ...record,
      authority: { kind: "credential", server: "not a URL", parameters: {} },
    })
    const before = made.count()
    await setup.broker.call(listCall({ account: view.label }), signal).catch(() => {})
    expect(made.count()).toBeGreaterThan(before)
    expect(made.allWiped()).toBe(true)
  })

  it("marks the connection to enter its key again when the service refuses the key", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.enable(setup.tool.connector, ["b1"])
    await settle()
    const signal = new AbortController().signal
    setup.server.refuse(true)
    const reply = await setup.broker.call(listCall({ account: view.label }), signal)
    expect(setup.lists).toEqual([`list 401 at ${setup.server.url}`])
    expect(JSON.stringify([reply, setup.log, setup.panel.snapshot()])).not.toContain(KEY)
    const refused = {
      en: "Notes did not accept the key (HTTP 401)",
      ja: "Notes がキーを受け付けませんでした（HTTP 401）",
    }
    expect(setup.connectionStore.get(view.id)).toMatchObject({
      status: "needs-reauth",
      statusReason: refused,
    })
    expect(
      setup.panel.snapshot().connections.find((connection) => connection.id === view.id),
    ).toMatchObject({ statusReason: refused })
    await expect(setup.broker.call(listCall({ account: view.label }), signal)).rejects.toThrow(
      "the key of the account",
    )
    setup.server.refuse(false)
    await setup.broker
      .call(listCall({ account: view.label, path: "/api/forbidden" }), signal)
      .catch(() => {})
    expect(setup.connectionStore.get(view.id)?.status).toBe("needs-reauth")
  })

  it("does not mark a connection whose key was entered again while an old run went on", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.enable(setup.tool.connector, ["b1"])
    await settle()
    const gate = setup.tool.holdList()
    const running = setup.broker.call(
      listCall({ account: view.label }),
      new AbortController().signal,
    )
    await gate.reached
    setup.server.keys.set("key-ann2", ANN)
    await setup.panel.connectCredential(OWNER, {
      provider: "notes",
      connectionId: view.id,
      values: { "api-key": "key-ann2" },
      plainHttp: true,
    })
    setup.server.keys.delete(KEY)
    gate.open()
    await running
    expect(setup.lists).toEqual([`list 401 at ${setup.server.url}`])
    expect(setup.connectionStore.get(view.id)?.status).toBe("active")
  })

  it("does not write a status on a store record of another time", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.connectionStore.setStatus(
      view.id,
      "needs-reauth",
      { en: "old" },
      {
        authorizedAt: view.authorizedAt - 1,
      },
    )
    expect(setup.connectionStore.get(view.id)?.status).toBe("active")
    await setup.connectionStore.setStatus(
      view.id,
      "needs-reauth",
      { en: "now" },
      {
        authorizedAt: view.authorizedAt,
      },
    )
    expect(setup.connectionStore.get(view.id)?.status).toBe("needs-reauth")
  })
})

describe("the accounts of a connector", () => {
  it("say how each account connects, so the settings can word its state", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    await setup.connectionStore.assign(botSubject("b1"), view.id, true)
    const connector = setup.catalog.get("notes")
    if (connector === undefined) throw new Error("no notes connector")
    const accounts = createConnectorAccounts({
      store: setup.connectionStore,
      providers: setup.providers,
    })
    expect(accounts.of(botSubject("b1"), connector)).toEqual([
      {
        connectionId: view.id,
        label: view.label,
        email: "ann@notes.test",
        method: "credential",
        status: "active",
        granted: true,
      },
    ])
  })
})

describe("disconnecting a credential connection", () => {
  it("forgets the key first, then the connection, its bots and its sender policy", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    const removal = await setup.panel.disconnect(OWNER, view.id)
    expect(removal).toEqual({
      connectionId: view.id,
      revoked: false,
      reason: "the key is still at Notes; remove it in the settings of Notes",
    })
    expect(setup.credentials.records.size).toBe(0)
    expect(setup.connectionStore.list()).toEqual([])
    expect(setup.connectionStore.isAssigned(botSubject("b1"), view.id)).toBe(false)
    expect(setup.senderStore.policy(view.id)).toBeUndefined()
    expect(setup.panel.snapshot().removals).toEqual([])
  })

  it("keeps the connection when the key cannot be forgotten", async () => {
    const setup = await credentialSetup()
    const view = await setup.connect()
    setup.credentials.deleteRecord = async () => {
      throw new Error("the store is locked")
    }
    await expect(setup.panel.disconnect(OWNER, view.id)).rejects.toThrow("the store is locked")
    expect(setup.connectionStore.get(view.id)).toBeDefined()
    expect(setup.connectionStore.isAssigned(botSubject("b1"), view.id)).toBe(true)
  })
})

describe("the send port of a credential connection", () => {
  const scheme: CredentialHttpScheme = {
    secret: "api-key",
    authorization: { kind: "bearer" },
    rejected: [401],
  }
  const port = async (options: { scheme?: CredentialHttpScheme; refused?: number[] } = {}) => {
    const server = await fakeKeyServer({ base: "/wiki" })
    const refused = options.refused ?? []
    const secret = secretOf(KEY)
    const sender = createCredentialHttp({
      server: server.url,
      scheme: options.scheme ?? scheme,
      secret,
      fetch: (url, init) => fetch(url, init),
      deadline: (ms) => AbortSignal.timeout(ms),
      rejection: {
        kind: "open",
        refuse: async (status) => {
          refused.push(status)
        },
      },
      warn: () => {},
    })
    const ask = (request: Partial<CredentialRequest>) =>
      sender.http.request({
        method: "GET",
        path: "/echo",
        maxResponseBytes: 10_000,
        timeoutMs: 5_000,
        signal: new AbortController().signal,
        ...request,
      })
    return { server, sender, secret, refused, ask }
  }

  it("sends only plain paths below the server", async () => {
    const { ask, server } = await port()
    for (const path of [
      "api",
      "//evil.example/x",
      "/a/../b",
      "/a/%2E%2e/b",
      "/a/./b",
      "/a\\b",
      "/a/%5cb",
      "/a/%5C..",
      "/a/..%2fb",
      "/a/%2e%2e%2Fb",
      "/a/b%2f..%2f..%2fc",
      "/a?b",
      "/a#b",
      "/a\nb",
      "/a//b",
    ]) {
      await expect(ask({ path })).rejects.toThrow("is not a plain path below the server")
    }
    expect(server.seen).toEqual([])
    expect((await ask({ path: "/api/projects/group%2Fproject" })).status).toBe(404)
    expect(server.seen.map((request) => request.path)).toEqual([
      "/wiki/api/projects/group%2Fproject",
    ])
    server.seen.length = 0
    await ask({ path: "" })
    expect(server.seen.map((request) => request.path)).toEqual(["/wiki"])
    server.seen.length = 0
    const answer = await ask({ path: "/echo", query: { team: "a b", n: "1" } })
    expect(answer.status).toBe(200)
    expect(server.seen[0]).toMatchObject({ path: "/wiki/echo", query: "?team=a+b&n=1" })
  })

  it("keeps the headers that carry the key and the server to itself", async () => {
    const { ask, server } = await port({
      scheme: {
        secret: "api-key",
        authorization: { kind: "header", name: "X-Api-Key" },
        rejected: [],
      },
    })
    for (const name of ["Authorization", "cookie", "HOST", "x-api-key"]) {
      await expect(ask({ headers: { [name]: "x" } })).rejects.toThrow(
        `the header "${name}" is set by bot-core`,
      )
    }
    await expect(
      ask({
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: { kind: "json", value: {} },
      }),
    ).rejects.toThrow('the header "Content-Type" comes from the body')
    await expect(ask({ headers: { "X-Team": "a", "x-team": "b" } })).rejects.toThrow(
      'the header "x-team" is given twice',
    )
    await ask({
      method: "POST",
      headers: { accept: "application/json" },
      body: { kind: "json", value: { a: 1 } },
    })
    expect(server.seen[0]?.headers).toMatchObject({
      "x-api-key": KEY,
      accept: "application/json",
      "content-type": "application/json",
    })
    expect(server.seen[0]?.headers.authorization).toBeUndefined()
    expect(server.seen[0]?.body).toBe('{"a":1}')
    await ask({
      method: "PUT",
      body: { kind: "bytes", type: "image/png", data: new Uint8Array([1, 2]) },
    })
    expect(server.seen[1]?.headers["content-type"]).toBe("image/png")
  })

  it("checks the method, the limits and the signal", async () => {
    const { ask } = await port()
    await expect(ask({ method: "HEAD" as never })).rejects.toThrow("the method is not one of")
    await expect(ask({ maxResponseBytes: 0 })).rejects.toThrow("maxResponseBytes must be")
    await expect(ask({ maxResponseBytes: 32 * 1024 * 1024 + 1 })).rejects.toThrow(
      "maxResponseBytes must be",
    )
    await expect(ask({ timeoutMs: 0 })).rejects.toThrow("timeoutMs must be")
    await expect(ask({ timeoutMs: 120_001 })).rejects.toThrow("timeoutMs must be")
    await expect(ask({ signal: undefined as never })).rejects.toThrow(
      "signal must be an AbortSignal",
    )
    await expect(
      ask({ method: "POST", body: { kind: "form", value: {} } as never }),
    ).rejects.toThrow("the body is not json or bytes")
    await expect(ask({ method: "POST", body: "text" as never })).rejects.toThrow(
      "the body is not json or bytes",
    )
  })

  it("stops a request when the caller stops it", async () => {
    const { ask, server } = await port()
    const caller = new AbortController()
    const asking = ask({ path: "/slow", signal: caller.signal })
    await expect.poll(() => server.seen.length).toBe(1)
    caller.abort()
    await expect(asking).rejects.toThrow(`the request to 127.0.0.1:${server.port} was stopped`)
  })

  it("stops the requests still on the way when it closes", async () => {
    const { ask, server, sender } = await port()
    const asking = ask({ path: "/slow" })
    await expect.poll(() => server.seen.length).toBe(1)
    sender.close()
    await expect(asking).rejects.toThrow(/^this connection was released$/)
  })

  it("does not follow a redirect, cuts a long answer and gives up after its time", async () => {
    const { ask, server } = await port()
    const moved = await ask({ path: "/moved" })
    expect(moved.status).toBe(302)
    expect(moved.headers.location).toBe(`${server.url}/api/auth.info`)
    expect(server.seen.map((request) => request.path)).toEqual(["/wiki/moved"])
    const cut = await ask({ path: "/big", maxResponseBytes: 100 })
    expect(cut.body.length).toBe(100)
    expect(cut.truncated).toBe(true)
    const whole = await ask({ path: "/big", maxResponseBytes: 1000 })
    expect(whole.body.length).toBe(1000)
    expect(whole.truncated).toBe(false)
    await expect(ask({ path: "/slow", timeoutMs: 50 })).rejects.toThrow(
      "did not answer within 50 ms",
    )
  })

  it("reports a refused key when opened for a run, and never when checking a key", async () => {
    const opened = await port()
    expect((await opened.ask({ path: "/api/auth.info" })).status).toBe(401)
    expect(opened.refused).toEqual([401])
    expect((await opened.ask({ path: "/api/forbidden" })).status).toBe(403)
    expect(opened.refused).toEqual([401])
    const server = await fakeKeyServer()
    const checking = createCredentialHttp({
      server: server.url,
      scheme,
      secret: secretOf(KEY),
      fetch: (url, init) => fetch(url, init),
      deadline: (ms) => AbortSignal.timeout(ms),
      rejection: { kind: "verify" },
      warn: () => {},
    })
    const answer = await checking.http.request({
      method: "POST",
      path: "/api/auth.info",
      maxResponseBytes: 1000,
      timeoutMs: 1000,
      signal: new AbortController().signal,
    })
    expect(answer.status).toBe(401)
  })

  it("wipes the key when it closes and refuses later requests", async () => {
    const { ask, sender, secret } = await port()
    await ask({})
    expect(secret.spent).toBe(false)
    sender.close()
    expect(secret.spent).toBe(true)
    await expect(ask({})).rejects.toThrow("this connection was released")
  })
})
