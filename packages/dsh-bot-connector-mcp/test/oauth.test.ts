import { describe, expect, it } from "vitest"
import { ORIGIN, oauthSetup, REDIRECT_URI } from "./support/oauth"

const WELL_KNOWN = "/.well-known/oauth-protected-resource"

describe("OAuth discovery", () => {
  it("follows the resource metadata URL of the challenge", async () => {
    const setup = await oauthSetup()
    setup.fake.setOAuth({ protectedResource: "none", metadataPath: "/custom/prm" })
    const view = await setup.created()
    expect(view.oauth?.resourceMetadataUrl).toBe(`${setup.fake.origin}/custom/prm`)
    expect(view.oauth?.resource).toBe(setup.fake.url)
    expect(view.oauth?.authorizationServer).toBe(setup.auth.url)
    expect(view.oauth?.scopes).toEqual(["read", "write"])
    expect(view.oauth?.discoveredAt).toBe(setup.clock.now())
  })

  it("reads the well-known URL with the path, then the one at the root", async () => {
    const withPath = await oauthSetup()
    const first = await withPath.created()
    expect(first.oauth?.resourceMetadataUrl).toBe(`${withPath.fake.origin}${WELL_KNOWN}/mcp`)

    const root = await oauthSetup({ id: "root" })
    root.fake.setOAuth({ protectedResource: "root" })
    const second = await root.created()
    expect(second.oauth?.resourceMetadataUrl).toBe(`${root.fake.origin}${WELL_KNOWN}`)
    expect(second.oauth?.resource).toBe(root.fake.url)
  })

  for (const mode of ["insert", "append", "oidc"] as const) {
    it(`reads the authorization server metadata through "${mode}"`, async () => {
      const setup = await oauthSetup({ issuerPath: "/as" })
      setup.auth.setMetadataMode(mode)
      const view = await setup.created()
      expect(view.oauth?.authorizationServer).toBe(setup.auth.url)
      expect(view.oauth?.authorizationEndpoint).toBe(`${setup.auth.url}/authorize`)
      expect(view.oauth?.tokenEndpoint).toBe(`${setup.auth.url}/token`)
      expect(view.oauth?.registrationEndpoint).toBe(`${setup.auth.url}/register`)
      expect(view.oauth?.revocationEndpoint).toBe(`${setup.auth.url}/revoke`)
    })
  }

  it("takes the scopes the definition asks for, then the challenge's, then the server's", async () => {
    const asked = await oauthSetup({ scopes: ["write"] })
    const first = await asked.created()
    expect(first.oauth?.scopes).toEqual(["write"])

    const challenged = await oauthSetup({ id: "challenged" })
    challenged.fake.setOAuth({ scope: "read" })
    const second = await challenged.created()
    expect(second.oauth?.scopes).toEqual(["read"])
  })

  it("refuses a resource that is not the server's", async () => {
    const setup = await oauthSetup()
    setup.fake.setOAuth({ resource: "https://other.example/mcp" })
    await expect(setup.created()).rejects.toThrow(
      `names "https://other.example/mcp", not "${setup.fake.url}"`,
    )
  })

  it("refuses an authorization server without S256", async () => {
    const setup = await oauthSetup()
    setup.auth.setOfferS256(false)
    await expect(setup.created()).rejects.toThrow(/does not offer PKCE with S256/)
  })

  it("refuses resource metadata without an authorization server", async () => {
    const setup = await oauthSetup()
    setup.fake.setOAuth({ authorizationServers: [] })
    await expect(setup.created()).rejects.toThrow(/names no authorization server/)
  })

  it("says which places it tried when the resource metadata is not there", async () => {
    const setup = await oauthSetup()
    setup.fake.setOAuth({ protectedResource: "none" })
    await expect(setup.created()).rejects.toThrow(
      `could not be read: ${setup.fake.origin}${WELL_KNOWN}/mcp answered 404`,
    )
  })

  it("refuses a server that answers without asking for a token", async () => {
    const setup = await oauthSetup()
    setup.fake.setOAuth(undefined)
    await expect(setup.created()).rejects.toThrow(/without asking for a token/)
  })

  it("refuses authorization server metadata of another issuer", async () => {
    const setup = await oauthSetup()
    setup.auth.setIssuerOverride("https://evil.example")
    await expect(setup.created()).rejects.toThrow(/is for "https:\/\/evil.example"/)
  })

  it("shows the failure as a problem of the server and keeps it out of the record", async () => {
    const setup = await oauthSetup()
    setup.auth.setOfferS256(false)
    await expect(setup.created()).rejects.toThrow(/S256/)
    expect(setup.store.get(setup.id)).toBeUndefined()
  })

  it("shows a failed reading again as an authorization problem of the server", async () => {
    const setup = await oauthSetup()
    await setup.created()
    setup.auth.setOfferS256(false)
    await expect(setup.servers.discover(setup.id)).rejects.toThrow(/S256/)
    expect(setup.servers.snapshot().servers[0]?.problem).toMatchObject({
      topic: "authorization",
      en: expect.stringMatching(/^The authorization server could not be read: /),
    })
  })
})

describe("the OAuth client", () => {
  it("is registered by the provider, and shown as registered", async () => {
    const setup = await oauthSetup()
    const draft = await setup.created()
    expect(draft.client).toMatchObject({ kind: "registered", configured: false })
    expect(setup.auth.registrations).toEqual([])
    const registered = await setup.servers.registerClient(setup.id, ORIGIN)
    expect(registered.client).toEqual({
      kind: "registered",
      clientId: "client-1",
      secretSet: false,
      configured: true,
    })
    expect(setup.auth.registrations[0]).toMatchObject({
      client_name: "dsh-bots (Notes)",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "read write",
    })
  })

  it("asks for the client secret method when the server offers only that", async () => {
    const setup = await oauthSetup()
    setup.auth.setAuthMethods(["client_secret_post"])
    await setup.created()
    await setup.servers.registerClient(setup.id, ORIGIN)
    expect(setup.auth.registrations[0]?.token_endpoint_auth_method).toBe("client_secret_post")
    expect(setup.view().client).toMatchObject({
      kind: "registered",
      secretSet: true,
      configured: true,
    })
  })

  it("is set up by hand when the server registers none", async () => {
    const setup = await oauthSetup()
    setup.auth.setRegistration(false)
    const draft = await setup.created()
    expect(draft.oauth?.registrationEndpoint).toBeUndefined()
    expect(draft.client).toEqual({
      kind: "configured",
      secretSet: false,
      configured: false,
    })
    await expect(setup.servers.registerClient(setup.id, ORIGIN)).rejects.toThrow(
      /sets up its OAuth client by hand/,
    )
    expect(setup.servers.snapshot().servers[0]?.problem).toMatchObject({
      topic: "authorization",
      en: expect.stringMatching(/^The OAuth client could not be registered: /),
    })
  })

  it("forgets the registered client when the server goes", async () => {
    const setup = await oauthSetup()
    await setup.created()
    await setup.servers.registerClient(setup.id, ORIGIN)
    await setup.servers.deleteServer(setup.id)
    const again = await setup.created()
    expect(again.client).toMatchObject({ kind: "registered", configured: false })
  })

  it("forgets the registered client when the auth changes", async () => {
    const setup = await oauthSetup()
    await setup.created()
    await setup.servers.registerClient(setup.id, ORIGIN)
    await setup.servers.update(setup.id, { auth: { kind: "header", header: { kind: "bearer" } } })
    const back = await setup.servers.update(setup.id, { auth: { kind: "oauth", scopes: [] } })
    expect(back.client).toMatchObject({ kind: "registered", configured: false })
  })

  it("refuses an origin that is not one", async () => {
    const setup = await oauthSetup()
    await setup.created()
    await expect(setup.servers.registerClient(setup.id, "not an origin")).rejects.toThrow(
      /origin is not a URL/,
    )
    await expect(setup.servers.registerClient(setup.id, `${ORIGIN}/settings`)).rejects.toThrow(
      /origin must be an http\(s\) origin without a path/,
    )
  })

  it("shows a refused origin as an authorization problem of the server", async () => {
    const setup = await oauthSetup()
    await setup.created()
    await expect(setup.servers.registerClient(setup.id, "not an origin")).rejects.toThrow()
    expect(setup.view().problem).toMatchObject({
      topic: "authorization",
      en: expect.stringMatching(/^The OAuth client could not be registered: .*origin is not a URL/),
      ja: expect.stringMatching(/^OAuth クライアントを登録できませんでした: /),
    })
  })
})

describe("an OAuth account", () => {
  const prepare = async (options: Parameters<typeof oauthSetup>[0] = {}) => {
    const setup = await oauthSetup(options)
    await setup.created()
    await setup.servers.registerClient(setup.id, ORIGIN)
    const account = await setup.addAccount()
    await setup.loadAndPin(account.id)
    return { setup, account }
  }

  it("signs in, names itself, and calls a tool with the access", async () => {
    const { setup, account } = await prepare({ scopes: ["read"] })
    expect(account.account.subject).toBe(account.id)
    expect(account.account.displayName).toBe("Work")
    expect(account.grantedScopes).toEqual(["read"])
    expect(setup.auth.authorizeRequests[0]).toMatchObject({
      resource: setup.fake.url,
      code_challenge_method: "S256",
    })
    expect(setup.auth.tokenRequests[0]?.form).toMatchObject({
      grant_type: "authorization_code",
      resource: setup.fake.url,
    })
    expect(setup.auth.tokenRequests[0]?.form.client_secret).toBeUndefined()
    const result = await setup.call("echo", { text: "hi" }, account.id)
    expect(JSON.stringify(result)).toContain("called echo")
    expect(setup.fake.headersOf("tools/call")[0]?.authorization).toMatch(/^Bearer access-/)
  })

  it("sends the resource when it refreshes the access", async () => {
    const { setup, account } = await prepare({ expiresIn: 1 })
    await setup.call("echo", { text: "hi" }, account.id)
    const refresh = setup.auth.tokenRequests.at(-1)
    expect(refresh?.form.grant_type).toBe("refresh_token")
    expect(refresh?.form.resource).toBe(setup.fake.url)
  })

  it("refreshes once on a 401, then asks for another sign-in", async () => {
    const { setup, account } = await prepare()
    setup.fake.setOAuth({ acceptToken: () => false })
    await expect(setup.call("echo", { text: "hi" }, account.id)).rejects.toThrow(
      /Sign in to it again/,
    )
    const refreshes = setup.auth.tokenRequests.filter(
      (request) => request.form.grant_type === "refresh_token",
    )
    expect(refreshes).toHaveLength(1)
    expect(setup.connections.connectionStore.get(account.id)?.status).toBe("needs-reauth")
  })

  it("names the scope the server says it needs", async () => {
    const { setup, account } = await prepare()
    setup.fake.setForbidden(true, "write")
    await expect(setup.call("echo", { text: "hi" }, account.id)).rejects.toThrow(
      /needs the scope "write"/,
    )
    expect(setup.connections.connectionStore.get(account.id)?.status).toBe("active")
  })

  it("keeps the tokens out of results, errors, logs and snapshots", async () => {
    const { setup, account } = await prepare()
    const result = JSON.stringify(await setup.call("echo", { text: "hi" }, account.id))
    expect(setup.fake.headersOf("tools/call")[0]?.authorization).toMatch(/^Bearer access-\d+$/)
    expect(setup.auth.tokenRequests.length).toBeGreaterThan(0)
    setup.fake.setOAuth({ acceptToken: () => false })
    const failure = await setup
      .call("echo", { text: "hi" }, account.id)
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
    const texts = [
      result,
      String(failure),
      JSON.stringify(setup.servers.snapshot()),
      setup.log.join("\n"),
    ]
    for (const text of texts) {
      expect(text).not.toMatch(/access-\d/)
      expect(text).not.toMatch(/refresh-\d/)
      expect(text).not.toMatch(/secret-\d/)
    }
  })
})
