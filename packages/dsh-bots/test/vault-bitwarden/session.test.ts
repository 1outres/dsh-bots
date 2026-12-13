import { VAULT_KIT } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { MAX_RESPONSE_BYTES, type Transport } from "../../src/vault-bitwarden/server/transport"
import { serverEndpoints } from "../../src/vault-bitwarden/server/urls"
import { createBitwardenSession, TOKEN_MARGIN_MS } from "../../src/vault-bitwarden/session"
import { decodeBody, FakeBitwardenServer } from "./support/fake-server"
import { fixture } from "./support/fixtures"

const encoder = new TextEncoder()
const signal = () => new AbortController().signal
const AT = 1_700_000_000_000

interface Built {
  readonly fake: FakeBitwardenServer
  readonly session: ReturnType<typeof createBitwardenSession>
  readonly clientSecret: Uint8Array
  readonly masterPassword: Uint8Array
  readonly clock: { now: number }
}

function build(options: { clientSecret?: Uint8Array; masterPassword?: Uint8Array } = {}): Built {
  const data = fixture("pbkdf2")
  const fake = new FakeBitwardenServer(data)
  const clock = { now: AT }
  const clientSecret = options.clientSecret ?? encoder.encode(data.plaintext.account.clientSecret)
  const masterPassword =
    options.masterPassword ?? encoder.encode(data.plaintext.account.masterPassword)
  const session = createBitwardenSession({
    server: serverEndpoints(data.server),
    clientId: data.plaintext.account.clientId,
    clientSecret,
    masterPassword,
    transport: fake,
    secret: (bytes) => VAULT_KIT.secret(bytes),
    now: () => clock.now,
  })
  return { fake, session, clientSecret, masterPassword, clock }
}

const formOf = (request: { bodyCopy?: Uint8Array }): URLSearchParams =>
  new URLSearchParams(decodeBody(request.bodyCopy ?? new Uint8Array()))

describe("a session", () => {
  it("uses one token until it is about to expire", async () => {
    const { fake, session, clock } = build()
    await session.open(signal())
    expect(fake.loginCount).toBe(1)
    await session.listItems(signal())
    await session.listItems(signal())
    expect(fake.loginCount).toBe(1)
    clock.now = AT + 7200 * 1000 - TOKEN_MARGIN_MS
    await session.listItems(signal())
    expect(fake.loginCount).toBe(2)
    await session.listItems(signal())
    expect(fake.loginCount).toBe(2)
    await session.close()
  })

  it("sends the form the server expects", async () => {
    const { fake, session } = build()
    await session.open(signal())
    const request = fake.requests[0]
    if (request === undefined) throw new Error("the session sent nothing")
    expect(request.method).toBe("POST")
    expect(request.url).toBe("https://vault.lab.local/identity/connect/token")
    expect(request.headers["content-type"]).toBe("application/x-www-form-urlencoded; charset=utf-8")
    expect(Object.fromEntries(formOf(request))).toEqual({
      scope: "api",
      client_id: "user.cf735800-63b3-4dc2-a91c-331c5f7b2992",
      deviceType: "25",
      deviceIdentifier: "c26548ec-b7dc-4252-a8a2-24fc8c8fe020",
      deviceName: "dsh-bots",
      grant_type: "client_credentials",
      client_secret: "cTgAMtqNiWGdPVSLDxTTmn0swLTfZk",
    })
    expect(request.body?.every((byte) => byte === 0)).toBe(true)
    await session.close()
  })

  it("encodes a client secret with bytes outside the URL alphabet", async () => {
    const { fake, session } = build({ clientSecret: encoder.encode("a b&c+é") })
    await session.open(signal())
    const request = fake.requests[0]
    if (request === undefined) throw new Error("the session sent nothing")
    expect(formOf(request).get("client_secret")).toBe("a b&c+é")
    expect(decodeBody(request.bodyCopy ?? new Uint8Array())).toContain(
      "client_secret=a%20b%26c%2B%C3%A9",
    )
    await session.close()
  })

  it("keeps the device identifier the same for one API key and changes it for another", async () => {
    const first = build()
    await first.session.open(signal())
    await first.session.close()
    const second = build()
    await second.session.open(signal())
    await second.session.close()
    const other = build({ clientSecret: encoder.encode("another-secret") })
    await other.session.open(signal())
    await other.session.close()
    const identifier = (built: Built): string => {
      const request = built.fake.requests[0]
      if (request === undefined) throw new Error("the session sent nothing")
      return formOf(request).get("deviceIdentifier") ?? ""
    }
    expect(identifier(first)).toBe(identifier(second))
    expect(identifier(other)).not.toBe(identifier(first))
  })

  it("sends the client headers and the bearer token", async () => {
    const { fake, session } = build()
    await session.open(signal())
    await session.listItems(signal())
    const request = fake.requests.find((each) => each.url.includes("/api/sync"))
    if (request === undefined) throw new Error("the session read no vault")
    expect(request.headers.authorization).toBe("Bearer access-token-1")
    expect(request.headers.accept).toBe("application/json")
    expect(request.headers["user-agent"]).toMatch(/^Bitwarden_CLI\//)
    expect(request.headers["bitwarden-client-name"]).toBe("cli")
    expect(request.headers["bitwarden-client-version"]).toBeDefined()
    expect(request.headers["device-type"]).toBe("25")
    await session.close()
  })

  it("keeps the setup secrets and the master key no longer than the session", async () => {
    const { session, clientSecret, masterPassword } = build()
    expect(masterPassword.some((byte) => byte !== 0)).toBe(true)
    await session.open(signal())
    expect(masterPassword.every((byte) => byte === 0)).toBe(true)
    const masterKey = session.keys.masterKey
    expect(masterKey.some((byte) => byte !== 0)).toBe(true)
    expect(clientSecret.some((byte) => byte !== 0)).toBe(true)
    await session.close()
    expect(clientSecret.every((byte) => byte === 0)).toBe(true)
    expect(masterKey.every((byte) => byte === 0)).toBe(true)
    expect(() => session.keys.clientSecret).toThrow()
    expect(() => session.keys.masterKey).toThrow()
  })

  it("wipes everything when the master password is wrong", async () => {
    const { session, clientSecret, masterPassword, fake } = build({
      masterPassword: encoder.encode("not the password"),
    })
    const error = await session.open(signal()).then(
      () => undefined,
      (thrown: unknown) => thrown as Error,
    )
    if (!(error instanceof Error)) throw new Error("no error")
    expect(error.message).toBe("the master password is not correct")
    expect(error.message).not.toContain("not the password")
    expect(masterPassword.every((byte) => byte === 0)).toBe(true)
    expect(clientSecret.every((byte) => byte === 0)).toBe(true)
    expect(fake.loginCount).toBe(1)
    await session.close()
    await expect(session.listItems(signal())).rejects.toThrow(/closed/)
  })

  it("does not log in again for calls that run at the same time", async () => {
    const { fake, session, clock } = build()
    await session.open(signal())
    clock.now = AT + 7200 * 1000
    await Promise.all([session.listItems(signal()), session.listItems(signal())])
    expect(fake.loginCount).toBe(2)
    await session.close()
  })

  it("stops an operation when it is closed meanwhile", async () => {
    const data = fixture("pbkdf2")
    const hanging: Transport = {
      request: (_request, abort) =>
        new Promise((_resolve, reject) => {
          abort.addEventListener("abort", () => reject(new Error("aborted")))
        }),
    }
    const session = createBitwardenSession({
      server: serverEndpoints(data.server),
      clientId: data.plaintext.account.clientId,
      clientSecret: encoder.encode(data.plaintext.account.clientSecret),
      masterPassword: encoder.encode(data.plaintext.account.masterPassword),
      transport: hanging,
      secret: (bytes) => VAULT_KIT.secret(bytes),
      now: () => AT,
    })
    const opening = session.open(signal())
    await session.close()
    await expect(opening).rejects.toThrow()
  })
})

describe("server answers", () => {
  it("refuses a redirect", async () => {
    const { fake, session } = build()
    fake.tokenProblem = { status: 302, body: {} }
    await expect(session.open(signal())).rejects.toThrow(/redirect/)
    await session.close()
  })

  it("names a refused API key", async () => {
    const { fake, session } = build()
    fake.tokenProblem = { status: 400, body: { error: "invalid_grant" } }
    await expect(session.open(signal())).rejects.toThrow(/personal API key/)
    await session.close()
  })

  it("names a rate limit", async () => {
    const { fake, session } = build()
    fake.tokenProblem = { status: 429, body: {} }
    await expect(session.open(signal())).rejects.toThrow(/limiting/)
    await session.close()
  })

  it("names a server failure", async () => {
    const { fake, session } = build()
    fake.profileProblem = { status: 500, body: {} }
    await expect(session.open(signal())).rejects.toThrow(/server failed/)
    await session.close()
  })

  it("refuses an answer that is too large", async () => {
    const data = fixture("pbkdf2")
    const token = new Uint8Array(
      Buffer.from(
        JSON.stringify({ ...data.token, access_token: "token", expires_in: 7200 }),
        "utf8",
      ),
    )
    const transport: Transport = {
      async request(request) {
        if (request.url.pathname.endsWith("/connect/token")) return { status: 200, body: token }
        return { status: 200, body: new Uint8Array(MAX_RESPONSE_BYTES + 1) }
      },
    }
    const session = createBitwardenSession({
      server: serverEndpoints(data.server),
      clientId: data.plaintext.account.clientId,
      clientSecret: encoder.encode(data.plaintext.account.clientSecret),
      masterPassword: encoder.encode(data.plaintext.account.masterPassword),
      transport,
      secret: (bytes) => VAULT_KIT.secret(bytes),
      now: () => AT,
    })
    await expect(session.open(signal())).rejects.toThrow(/too large/)
    await session.close()
  })

  it("refuses an answer that is not JSON", async () => {
    const data = fixture("pbkdf2")
    const transport: Transport = {
      async request() {
        return { status: 200, body: encoder.encode("<html>not json</html>") }
      },
    }
    const session = createBitwardenSession({
      server: serverEndpoints(data.server),
      clientId: data.plaintext.account.clientId,
      clientSecret: encoder.encode(data.plaintext.account.clientSecret),
      masterPassword: encoder.encode(data.plaintext.account.masterPassword),
      transport,
      secret: (bytes) => VAULT_KIT.secret(bytes),
      now: () => AT,
    })
    await expect(session.open(signal())).rejects.toThrow(/cannot read/)
    await session.close()
  })
})
