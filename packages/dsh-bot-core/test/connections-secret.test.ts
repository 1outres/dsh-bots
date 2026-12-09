import { describe, expect, it } from "vitest"
import type {
  BotConnectionProvider,
  BotConnector,
  BotSecretConnectionProvider,
} from "../src/contract"
import { connectorTools } from "../src/contract"
import { providerProblem } from "../src/host/connections/providers"
import { botSubject } from "../src/shared/connectors"
import type { SecretBytes } from "../src/vault-contract"
import { connectionsSetup, OWNER } from "./connections-support"

interface DemoAccess {
  readonly values: Readonly<Record<string, SecretBytes>>
}

async function textsOf(values: Readonly<Record<string, SecretBytes>>) {
  const decoder = new TextDecoder()
  const texts: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    texts[key] = await value.copy().use((bytes) => decoder.decode(bytes))
  }
  return texts
}

function demoProvider(change: Record<string, unknown> = {}) {
  const opened: {
    readonly connectionId: string
    readonly values: Readonly<Record<string, SecretBytes>>
  }[] = []
  const provider: BotSecretConnectionProvider<DemoAccess> = {
    kind: "secret",
    id: "mcp-demo",
    name: "Demo",
    identity: "named",
    fields: [
      { key: "TOKEN", kind: "secret", label: { en: "Token" }, maxLength: 8192 },
      { key: "TEAM", kind: "secret", label: { en: "Team" }, maxLength: 64 },
    ],
    open({ info, values }) {
      opened.push({ connectionId: info.id, values })
      return { values }
    },
    ...change,
  } as BotSecretConnectionProvider<DemoAccess>
  return { provider, opened }
}

function demoConnector() {
  const tools = connectorTools<DemoAccess>()
  const connector: BotConnector<undefined, DemoAccess> = {
    id: "demo",
    name: "Demo",
    subjects: ["bot"],
    sessions: "main",
    connections: { kind: "secret", provider: "mcp-demo" },
    tools: [
      tools.tool({
        name: "show",
        description: "Show the stored values.",
        parameters: {},
        permission: "allow",
        preview: () => ({ title: "Show", fields: [] }),
        async execute(_args, run) {
          return { data: await textsOf(run.connection?.access.values ?? {}) }
        },
      }),
    ],
  }
  return connector as BotConnector<unknown, unknown>
}

function setupSecret() {
  const demo = demoProvider()
  return {
    ...connectionsSetup({
      providers: [demo.provider as BotConnectionProvider],
      connectors: [demoConnector()],
      fetch: async () => {
        throw new Error("no HTTP here")
      },
    }),
    demo,
  }
}

const connect = (setup: ReturnType<typeof setupSecret>, request: Record<string, unknown> = {}) =>
  setup.panel.connectCredential(OWNER, {
    provider: "mcp-demo",
    services: ["demo"],
    values: { TOKEN: "abc", TEAM: "one" },
    label: "work",
    subject: botSubject("b1"),
    ...request,
  })

const connected = async (result: Awaited<ReturnType<typeof connect>>) => {
  if (!result.connected) throw new Error(`not connected: ${result.reason.en}`)
  return result.view
}

describe("secret providers at registration", () => {
  it("accept a named provider whose fields are all secrets", () => {
    expect(providerProblem(demoProvider().provider as BotConnectionProvider)).toBeUndefined()
  })

  it("refuse a provider whose declaration does not hold", () => {
    const field = { key: "TOKEN", kind: "secret", label: { en: "Token" }, maxLength: 8192 }
    const cases: [Record<string, unknown>, string][] = [
      [{ identity: undefined }, "secret providers name their accounts"],
      [{ identity: "other" }, 'identity is not "named"'],
      [{ open: undefined }, 'provider "mcp-demo" has no open'],
      [{ fields: [] }, 'provider "mcp-demo" has 1 to 32 fields'],
      [
        { fields: [{ ...field, kind: "text", required: false }] },
        "the fields of a secret provider are all secrets",
      ],
      [{ fields: [{ ...field, maxLength: 8193 }] }, "maxLength that is not 1 to 8192"],
      [{ fields: [{ ...field, key: "1token" }] }, "a field key that is not"],
    ]
    for (const [change, problem] of cases) {
      expect(
        providerProblem({ ...demoProvider().provider, ...change } as BotConnectionProvider),
      ).toContain(problem)
    }
  })
})

describe("a secret connection", () => {
  it("asks for the name and the values, keeps them in the credential store and opens with them", async () => {
    const setup = setupSecret()
    const view = await connected(await connect(setup))
    expect(view).toMatchObject({ method: "secret", label: "work" })
    expect("parameters" in view).toBe(false)
    const record = setup.connectionStore.get(view.id)
    if (record === undefined) throw new Error("no record")
    expect(record.authority).toEqual({ kind: "secret" })
    expect(setup.credentials.records.get(`bot-core/secret-${view.id}`)).toMatchObject({
      payload: { secrets: { TOKEN: "abc", TEAM: "one" } },
    })
    const opened = await setup.open(record, new AbortController().signal)
    expect(await textsOf((opened.connection.access as DemoAccess).values)).toEqual({
      TOKEN: "abc",
      TEAM: "one",
    })
    expect(setup.demo.opened.map((entry) => entry.connectionId)).toEqual([view.id])
    expect(await textsOf(setup.demo.opened[0]?.values ?? {})).toEqual({ TOKEN: "abc", TEAM: "one" })
    const connector = setup.catalog.get("demo")
    if (connector === undefined) throw new Error("the demo connector is not registered")
    expect(setup.accounts.usable(botSubject("b1"), connector)).toHaveLength(1)
  })

  it("enters the values of an existing connection again by its id", async () => {
    const setup = setupSecret()
    const view = await connected(await connect(setup))
    const again = await connected(
      await connect(setup, {
        services: undefined,
        connectionId: view.id,
        values: { TOKEN: "def", TEAM: "two" },
      }),
    )
    expect(again.id).toBe(view.id)
    expect(setup.credentials.records.get(`bot-core/secret-${view.id}`)).toMatchObject({
      payload: { secrets: { TOKEN: "def", TEAM: "two" } },
    })
  })

  it("refuses a value that is missing or too long", async () => {
    const setup = setupSecret()
    await expect(connect(setup, { values: { TOKEN: "abc" } })).rejects.toThrow(
      'the field "Team" is required',
    )
    await expect(
      connect(setup, { values: { TOKEN: "a".repeat(8193), TEAM: "one" } }),
    ).rejects.toThrow('the field "Token" is longer than 8192 characters')
  })

  it("removes the record when the account is disconnected or forgotten", async () => {
    const setup = setupSecret()
    const view = await connected(await connect(setup))
    await setup.panel.disconnect(OWNER, view.id)
    expect(setup.connectionStore.get(view.id)).toBeUndefined()
    expect(setup.credentials.records.has(`bot-core/secret-${view.id}`)).toBe(false)
    const second = await connected(await connect(setup))
    await setup.forget("mcp-demo")
    expect(setup.connectionStore.get(second.id)).toBeUndefined()
    expect(setup.credentials.records.has(`bot-core/secret-${second.id}`)).toBe(false)
  })
})
