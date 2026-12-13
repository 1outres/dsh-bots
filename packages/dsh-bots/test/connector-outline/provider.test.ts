import { describe, expect, it } from "vitest"
import { outlineProvider } from "../../src/connector-outline/host/provider"
import { ANN, ANN_KEY, TEAM } from "./support/fake-outline"
import { outlineSetup } from "./support/setup"

describe("connecting an Outline account with an API key", () => {
  it("checks the key with auth.info and names the account by its team and user", async () => {
    const setup = await outlineSetup()
    const view = await setup.connect()
    const port = new URL(setup.fake.url).port
    expect(view).toMatchObject({
      provider: "outline",
      method: "credential",
      label: `Ann (127.0.0.1:${port})`,
      server: setup.fake.url,
      account: { subject: `${TEAM.id}:${ANN.id}`, email: ANN.email, displayName: "Ann" },
      status: "active",
    })
    const [check] = setup.fake.calls("auth.info")
    expect(check?.method).toBe("POST")
    expect(check?.headers.authorization).toBe(`Bearer ${ANN_KEY}`)
    expect(check?.headers.accept).toBe("application/json")
    expect(check?.headers["content-type"]).toBe("application/json")
    expect(check?.headers["x-api-version"]).toBeUndefined()
    expect(check?.headers["x-client-version"]).toBeUndefined()
    expect(JSON.stringify([setup.panel.snapshot(), setup.log])).not.toContain(ANN_KEY)
  })

  it("says so when Outline does not accept the key", async () => {
    const setup = await outlineSetup()
    expect(await setup.attempt(`ol_api_${"x".repeat(38)}`)).toEqual({
      connected: false,
      reason: {
        en: "Outline did not accept the key: Invalid API key.",
        ja: "Outline がキーを受け付けませんでした（Invalid API key）。",
      },
    })
    expect(setup.connectionStore.list()).toEqual([])
  })

  it("names the scope the key lacks to read who it belongs to", async () => {
    const setup = await outlineSetup()
    setup.fake.keys.set(ANN_KEY, { user: ANN.id, scopes: ["documents:read", "documents:write"] })
    expect(await setup.attempt()).toEqual({
      connected: false,
      reason: {
        en: "The key has no auth:read (or read) scope, so Outline does not say whose key it is.",
        ja: "キーに auth:read（または read）のスコープがないため、Outline がだれのキーかを教えてくれません。",
      },
    })
    expect(setup.connectionStore.list()).toEqual([])
  })

  it("tells the URL to enter when the server forwards to another one", async () => {
    const setup = await outlineSetup()
    expect(await setup.attempt(ANN_KEY, { server: `${setup.fake.url}/moved` })).toEqual({
      connected: false,
      reason: {
        en: "This URL forwards to https://wiki.example.com. Enter that URL instead.",
        ja: "このURLは https://wiki.example.com に転送されます。転送先のURLを入れてください。",
      },
    })
  })

  it("says so when the URL does not answer like Outline", async () => {
    const setup = await outlineSetup()
    expect(await setup.attempt(ANN_KEY, { server: `${setup.fake.url}/not-outline` })).toEqual({
      connected: false,
      reason: {
        en: "This URL did not answer like Outline (HTTP 404). Check the URL.",
        ja: "このURLは Outline の応答を返しませんでした（HTTP 404）。URLを確かめてください。",
      },
    })
  })

  it("declares the Outline URL, the key field and the bearer header", () => {
    const provider = outlineProvider({
      fetchUpload: () => Promise.reject(new Error("no uploads here")),
      fetchDownload: () => Promise.reject(new Error("no downloads here")),
      deadline: (ms) => AbortSignal.timeout(ms),
    })
    expect({
      id: provider.id,
      kind: provider.kind,
      guide: provider.guide,
      server: provider.server,
      fields: provider.fields,
      http: provider.http,
    }).toEqual({
      id: "outline",
      kind: "credential",
      guide: "https://github.com/1outres/dsh-bots/blob/main/docs/outline-connector-setup.md",
      server: {
        kind: "asked",
        label: { en: "Outline URL", ja: "Outline の URL" },
        help: {
          en: "The address you open Outline at, without /api.",
          ja: "Outline を開くときのアドレスです。/api は付けません。",
        },
        example: "https://wiki.example.com",
      },
      fields: [
        {
          key: "api-key",
          kind: "secret",
          label: { en: "API key", ja: "API キー" },
          help: {
            en: "Make it in Outline: Settings → API. Give it the read and write scopes.",
            ja: "Outline の「設定 → API」で作ります。スコープは read と write を付けます。",
          },
          pattern: "^(ol_api_)?\\w{38}$",
          maxLength: 45,
        },
      ],
      http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [401] },
    })
  })
})
