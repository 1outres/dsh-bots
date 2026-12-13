import { describe, expect, it } from "vitest"
import { redmineProvider } from "../../src/connector-redmine/host/provider"
import { ANN, BOT, BOT_KEY } from "./support/fake-redmine"
import { redmineSetup } from "./support/setup"

describe("connecting a Redmine account with an API key", () => {
  it("checks the key with users/current.json and names the account by its user id", async () => {
    const setup = await redmineSetup()
    const view = await setup.connect()
    const port = new URL(setup.fake.url).port
    expect(view).toMatchObject({
      provider: "redmine",
      method: "credential",
      label: `Bot User (127.0.0.1:${port})`,
      server: setup.fake.url,
      account: { subject: String(BOT.id), email: BOT.mail, displayName: "Bot User" },
      status: "active",
    })
    const checks = setup.fake.calls("/users/current.json")
    expect(checks).toHaveLength(1)
    const [check] = checks
    expect(check?.method).toBe("GET")
    expect(check?.query).toEqual({})
    expect(check?.headers["x-redmine-api-key"]).toBe(BOT_KEY)
    expect(check?.headers["x-redmine-switch-user"]).toBeUndefined()
    expect(check?.headers.accept).toBe("application/json")
    expect(check?.headers["content-type"]).toBeUndefined()
    expect(JSON.stringify([setup.panel.snapshot(), setup.log])).not.toContain(BOT_KEY)
  })

  it("keeps working under a subdirectory of the server", async () => {
    const setup = await redmineSetup({ base: "/redmine" })
    const view = await setup.connect()
    expect(view).toMatchObject({
      server: setup.fake.url,
      account: { subject: String(BOT.id) },
      status: "active",
    })
    expect(setup.fake.calls("/users/current.json")).toHaveLength(1)
  })

  it("says so when Redmine does not accept the key", async () => {
    const setup = await redmineSetup()
    const wrong = "0".repeat(40)
    const result = await setup.attempt(wrong)
    expect(result).toEqual({
      connected: false,
      reason: {
        en: "Redmine did not accept the key. It may be wrong, reset or deleted: copy it again from My account → API access key.",
        ja: "Redmine がキーを受け付けませんでした。キーが間違っているか、リセットまたは削除された可能性があります。「個人設定 → API アクセスキー」からもう一度コピーしてください。",
      },
    })
    expect(JSON.stringify(result)).not.toContain(wrong)
    expect(setup.connectionStore.list()).toEqual([])
  })

  it("says so when the REST API is off or the account cannot use it", async () => {
    const setup = await redmineSetup()
    setup.fake.state.apiEnabled = false
    expect(await setup.attempt()).toEqual({
      connected: false,
      reason: {
        en: "The REST API may be off, or this account cannot use it. Ask a Redmine administrator to turn on Administration → Settings → API → Enable REST web service.",
        ja: "REST API が無効か、このアカウントが使えません。Redmine の管理者に『管理 → 設定 → API → REST による Web サービスを有効にする』を頼んでください。",
      },
    })
    expect(setup.connectionStore.list()).toEqual([])
  })

  it("tells the URL to enter when the server forwards to another one", async () => {
    const setup = await redmineSetup()
    const result = await setup.attempt(BOT_KEY, { server: `${setup.fake.url}/moved` })
    expect(result).toEqual({
      connected: false,
      reason: {
        en: "This URL forwards to https://redmine.example.com. Enter that URL instead.",
        ja: "このURLは https://redmine.example.com に転送されます。転送先のURLを入れてください。",
      },
    })
  })

  it("says that a redirect to a sign-in page is not the Redmine root", async () => {
    const setup = await redmineSetup()
    const port = new URL(setup.fake.url).port
    setup.fake.fail("/users/current.json", {
      status: 302,
      location: "/login?back_url=http%3A%2F%2Fredmine.example.com%2Fusers%2Fcurrent.json",
    })
    expect(await setup.attempt()).toEqual({
      connected: false,
      reason: {
        en: `Redmine sent this request to http://127.0.0.1:${port}/login. That is usually a sign-in page: check that the URL is the Redmine root, and turn on the REST API.`,
        ja: `Redmine はこの要求を http://127.0.0.1:${port}/login に送りました。ふつうはサインインのページです。URL が Redmine のルートか確かめ、REST API を有効にしてください。`,
      },
    })
  })

  it("keeps the path of a redirect to the base of a subdirectory install", async () => {
    const setup = await redmineSetup({ base: "/redmine" })
    setup.fake.fail("/users/current.json", {
      status: 301,
      location: "/redmine/users/current.json",
    })
    expect(await setup.attempt()).toEqual({
      connected: false,
      reason: {
        en: `This URL forwards to ${setup.fake.url}. Enter that URL instead.`,
        ja: `このURLは ${setup.fake.url} に転送されます。転送先のURLを入れてください。`,
      },
    })
  })

  it("says so when the URL does not answer like Redmine", async () => {
    const setup = await redmineSetup()
    const result = await setup.attempt(BOT_KEY, { server: `${setup.fake.url}/not-redmine` })
    expect(result).toEqual({
      connected: false,
      reason: {
        en: "This URL did not answer like Redmine.",
        ja: "このURLは Redmine の応答を返しませんでした。",
      },
    })
  })

  it("says so when the answer has no user", async () => {
    const setup = await redmineSetup()
    setup.fake.fail("/users/current.json", {
      status: 200,
      body: JSON.stringify({ user: {} }),
      contentType: "application/json",
    })
    expect(await setup.attempt()).toEqual({
      connected: false,
      reason: {
        en: "This URL did not answer like Redmine.",
        ja: "このURLは Redmine の応答を返しませんでした。",
      },
    })
  })

  it("read a hidden email as no email", async () => {
    const setup = await redmineSetup()
    const ann = setup.fake.users.get(ANN.id)
    if (ann === undefined) throw new Error("no Ann")
    ann.hideMail = true
    const view = await setup.connect(ANN.apiKey)
    expect(view.account).toEqual({ subject: String(ANN.id), displayName: "Ann Example" })
  })

  it("declares the Redmine URL, the key field and the key header", () => {
    const provider = redmineProvider()
    expect({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      guide: provider.guide,
      server: provider.server,
      fields: provider.fields,
      http: provider.http,
    }).toEqual({
      id: "redmine",
      name: "Redmine",
      kind: "credential",
      guide: "https://github.com/1outres/dsh-bots/blob/main/docs/redmine-connector-setup.md",
      server: {
        kind: "asked",
        label: { en: "Redmine URL", ja: "Redmine の URL" },
        help: {
          en: "The address you open Redmine at, also under a subdirectory; do not add .json.",
          ja: "Redmine を開くときのアドレスです。サブディレクトリもそのまま入れます。.json は付けません。",
        },
        example: "https://redmine.example.com",
      },
      fields: [
        {
          key: "api-key",
          kind: "secret",
          label: { en: "API key", ja: "API キー" },
          help: {
            en: "Find it in Redmine: My account → API access key. Use a user made for the bot, not an administrator.",
            ja: "Redmine の「個人設定 → API アクセスキー」で見られます。管理者ではなく、ボット用に作ったユーザを使ってください。",
          },
          pattern: "^[0-9a-f]{40}$",
          maxLength: 40,
        },
      ],
      http: {
        secret: "api-key",
        authorization: { kind: "header", name: "X-Redmine-API-Key" },
        rejected: [401],
      },
    })
  })
})
