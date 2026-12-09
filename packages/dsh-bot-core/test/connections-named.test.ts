import { describe, expect, it } from "vitest"
import type {
  BotConnectionProvider,
  BotCredentialConnectionProvider,
  CredentialCheck,
  CredentialOpened,
} from "../src/contract"
import { providerProblem } from "../src/host/connections/providers"
import type { ConnectionView } from "../src/shared/connections"
import { connectionsSetup, OWNER } from "./connections-support"
import {
  ANN,
  connectedView,
  fakeKeyServer,
  NOTES_FIELDS,
  notesConnector,
} from "./credential-support"

const noFetch = async () => {
  throw new Error("no OAuth here")
}

interface NamedOptions {
  readonly fixed?: string
  readonly answer?: "account" | "label" | "refused"
}

function namedProvider(options: NamedOptions = {}) {
  const opened: CredentialOpened[] = []
  const checks: CredentialCheck[] = []
  const provider: BotCredentialConnectionProvider<CredentialOpened> = {
    kind: "credential",
    id: "notes",
    name: "Notes",
    identity: "named",
    server:
      options.fixed === undefined
        ? {
            kind: "asked",
            label: { en: "Notes URL", ja: "Notes の URL" },
            example: "https://notes.example.com",
          }
        : { kind: "fixed", url: options.fixed },
    fields: NOTES_FIELDS,
    http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [401] },
    async verify(check, signal) {
      checks.push(check)
      const answer = await check.http.request({
        method: "POST",
        path: "/api/auth.info",
        body: { kind: "json", value: {} },
        maxResponseBytes: 65_536,
        timeoutMs: 5_000,
        signal,
      })
      if (options.answer === "refused" || answer.status === 401) {
        return {
          ok: false,
          reason: { en: "Notes refused the key", ja: "Notes がキーを断りました" },
        }
      }
      if (options.answer === "account") {
        return { ok: true, account: { subject: "t1:u1", displayName: "Ann" } }
      }
      if (options.answer === "label") return { ok: true, label: "Ann" }
      return { ok: true }
    },
    open(value) {
      opened.push(value)
      return value
    },
  }
  return { provider: provider as BotConnectionProvider, opened, checks }
}

async function setup(options: NamedOptions = {}) {
  const server = await fakeKeyServer({ base: "/wiki" })
  server.keys.set("key-ann1", ANN)
  const named = namedProvider(
    options.fixed === undefined ? options : { ...options, fixed: server.url },
  )
  const lists: string[] = []
  const { connector } = notesConnector(lists)
  const connections = connectionsSetup({
    providers: [named.provider],
    connectors: [connector],
    fetch: noFetch,
  })
  const connect = async (request: Record<string, unknown>) =>
    connections.panel.connectCredential(OWNER, { provider: "notes", ...request })
  const request = (extra: Record<string, unknown> = {}) => ({
    services: ["notes"],
    values: { "api-key": "key-ann1" },
    label: "Ann",
    ...(options.fixed === undefined
      ? { server: server.url, plainHttp: true }
      : options.fixed === server.url
        ? {}
        : {}),
    ...extra,
  })
  return { ...connections, server, named, connect, request }
}

const subjectIsId = (view: ConnectionView) => {
  expect(view.account.subject).toBe(view.id)
}

describe("a provider whose accounts are named", () => {
  it("registers with the named identity, and refuses an identity it cannot use", () => {
    expect(providerProblem(namedProvider().provider)).toBeUndefined()
    const base = namedProvider().provider as BotCredentialConnectionProvider<unknown>
    expect(
      providerProblem({ ...base, identity: "by-email" } as unknown as BotConnectionProvider),
    ).toBe('provider "notes": identity is not "named"')
    expect(
      providerProblem({ ...base, kind: "managed" } as unknown as BotConnectionProvider),
    ).toMatch(/identity "named" is not part of a managed provider/)
    expect(providerProblem({ ...base, kind: "oauth" } as unknown as BotConnectionProvider)).toMatch(
      /has no oauth endpoints/,
    )
  })

  it("needs the name of the account, within the limits of a connection label", async () => {
    const named = await setup()
    await expect(named.connect(named.request({ label: undefined }))).rejects.toThrow(/name/)
    await expect(named.connect(named.request({ label: "   " }))).rejects.toThrow()
    await expect(named.connect(named.request({ label: "a".repeat(61) }))).rejects.toThrow(/60/)
  })

  it("makes the account subject the new connection id and the name its label", async () => {
    const named = await setup()
    const view = connectedView(await named.connect(named.request({ label: "Ann" })))
    expect(view.label).toBe("Ann")
    expect(view.account.displayName).toBe("Ann")
    expect(view.account.email).toBeUndefined()
    subjectIsId(view)
    expect(named.connectionStore.list()).toHaveLength(1)
  })

  it("records the same key again as another account, without matching one", async () => {
    const named = await setup()
    const first = connectedView(await named.connect(named.request({ label: "Ann" })))
    const second = connectedView(await named.connect(named.request({ label: "Ann again" })))
    expect(second.id).not.toBe(first.id)
    subjectIsId(second)
    expect(named.connectionStore.list()).toHaveLength(2)
  })

  it("keeps the connection and the subject when the key is entered again", async () => {
    const named = await setup()
    const first = connectedView(await named.connect(named.request({ label: "Ann" })))
    const again = connectedView(
      await named.connect({
        connectionId: first.id,
        values: { "api-key": "key-ann1" },
        plainHttp: true,
      }),
    )
    expect(again.id).toBe(first.id)
    expect(again.label).toBe("Ann")
    subjectIsId(again)
    expect(named.connectionStore.list()).toHaveLength(1)
    const renamed = connectedView(
      await named.connect({
        connectionId: first.id,
        values: { "api-key": "key-ann1" },
        label: "Ann B",
        plainHttp: true,
      }),
    )
    expect(renamed.label).toBe("Ann B")
  })

  it("takes only ok or a reason from verify", async () => {
    for (const answer of ["account", "label"] as const) {
      const named = await setup({ answer })
      await expect(named.connect(named.request())).rejects.toThrow(/must not/)
      expect(named.connectionStore.list()).toEqual([])
    }
    const refused = await setup({ answer: "refused" })
    const view = await refused.connect(refused.request())
    expect(view).toEqual({
      connected: false,
      reason: { en: "Notes refused the key", ja: "Notes がキーを断りました" },
    })
    expect(refused.connectionStore.list()).toEqual([])
  })

  it("shows the account as named in the provider's view", async () => {
    const named = await setup()
    const view = connectedView(await named.connect(named.request()))
    const provider = named.panel.snapshot().providers[0]
    expect(provider.identity).toBe("named")
    expect(provider.method).toMatchObject({ kind: "credential", server: { kind: "asked" } })
    expect(view.method).toBe("credential")
  })
})

describe("a fixed server", () => {
  it("uses the fixed URL and asks the request for no server", async () => {
    const fixed = await setup({ fixed: "placeholder" })
    const view = connectedView(await fixed.connect(fixed.request()))
    expect(view).toMatchObject({ method: "credential", server: fixed.server.url })
    expect(fixed.named.checks[0].server).toBe(fixed.server.url)
    expect(fixed.server.seen).toHaveLength(1)
    expect(fixed.server.seen[0].path).toBe("/wiki/api/auth.info")
  })

  it("needs no plain http consent for the URL the owner fixed", async () => {
    const fixed = await setup({ fixed: "placeholder" })
    expect(fixed.server.url.startsWith("http://")).toBe(true)
    const view = connectedView(
      await fixed.connect({ services: ["notes"], values: { "api-key": "key-ann1" }, label: "Ann" }),
    )
    expect(view.id).toBeTruthy()
  })

  it("never takes a server or a consent from the request", async () => {
    const fixed = await setup({ fixed: "placeholder" })
    await expect(fixed.connect(fixed.request({ server: "https://evil.example" }))).rejects.toThrow(
      /fixed/,
    )
    await expect(fixed.connect(fixed.request({ plainHttp: true }))).rejects.toThrow(/fixed/)
    expect(fixed.server.seen).toEqual([])
  })

  it("is shown to the client as a fixed server", async () => {
    const fixed = await setup({ fixed: "placeholder" })
    expect(fixed.panel.snapshot().providers[0].method).toMatchObject({
      kind: "credential",
      server: { kind: "fixed", url: fixed.server.url },
    })
  })

  it("is checked when the provider is registered", () => {
    const provider = namedProvider().provider as BotCredentialConnectionProvider<unknown>
    expect(providerProblem({ ...provider, server: { kind: "fixed", url: "notes.example" } })).toBe(
      'provider "notes": server.url is not an http or https URL',
    )
    expect(
      providerProblem({ ...provider, server: { kind: "fixed", url: "ftp://notes.example" } }),
    ).toBe('provider "notes": server.url is not an http or https URL')
    expect(
      providerProblem({
        ...provider,
        server: { kind: "asked", label: { en: "Notes URL" }, example: " " },
      }),
    ).toBe('provider "notes" has no server example')
  })
})
