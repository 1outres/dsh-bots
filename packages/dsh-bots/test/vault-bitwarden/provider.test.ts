import { type SecretBytes, VAULT_KIT, type VaultSetup } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { bitwardenProvider } from "../../src/vault-bitwarden/provider"
import type { Transport } from "../../src/vault-bitwarden/server/transport"
import { SessionKeys } from "../../src/vault-bitwarden/session-keys"
import { FakeBitwardenServer } from "./support/fake-server"
import { fixture } from "./support/fixtures"

const encoder = new TextEncoder()
const signal = () => new AbortController().signal

interface SetupOptions {
  readonly server?: string
  readonly clientId?: string
  readonly clientSecret?: string
  readonly masterPassword?: string
  readonly withoutClientSecret?: boolean
  readonly withoutMasterPassword?: boolean
}

interface Built {
  readonly setup: VaultSetup
  readonly secrets: readonly SecretBytes[]
  readonly fake: FakeBitwardenServer
  readonly provider: ReturnType<typeof bitwardenProvider>
}

function build(options: SetupOptions = {}): Built {
  const data = fixture("pbkdf2")
  const fake = new FakeBitwardenServer(data)
  const secrets: SecretBytes[] = []
  const secretOf = (text: string): SecretBytes => {
    const secret = VAULT_KIT.secret(encoder.encode(text))
    secrets.push(secret)
    return secret
  }
  const secretValues: Record<string, SecretBytes> = {}
  if (options.withoutClientSecret !== true) {
    secretValues.client_secret = secretOf(
      options.clientSecret ?? data.plaintext.account.clientSecret,
    )
  }
  if (options.withoutMasterPassword !== true) {
    secretValues.master_password = secretOf(
      options.masterPassword ?? data.plaintext.account.masterPassword,
    )
  }
  const setup: VaultSetup = {
    text: {
      server: options.server ?? data.server,
      client_id: options.clientId ?? data.plaintext.account.clientId,
    },
    secrets: secretValues,
  }
  const provider = bitwardenProvider({
    transport: fake,
    secret: (bytes) => VAULT_KIT.secret(bytes),
    now: () => 1_700_000_000_000,
  })
  return { setup, secrets, fake, provider }
}

describe("the provider", () => {
  it("declares what it can read", () => {
    const { provider } = build()
    expect(provider.id).toBe("bitwarden")
    expect(provider.name).toBe("Bitwarden / Vaultwarden")
    expect(provider.kinds).toEqual(["password", "otp", "passkey"])
    expect(provider.guide).toBe("https://github.com/1outres/dsh-bots/blob/main/docs/bitwarden.md")
    expect(provider.setup.map((field) => field.key)).toEqual([
      "server",
      "client_id",
      "client_secret",
      "master_password",
    ])
    expect(
      provider.setup.filter((field) => field.kind === "secret").map((field) => field.key),
    ).toEqual(["client_secret", "master_password"])
  })

  it("opens a session and uses up the setup secrets", async () => {
    const { setup, secrets, provider } = build()
    const session = await provider.open(setup, signal())
    expect(session).toBeDefined()
    expect(secrets.every((secret) => secret.spent)).toBe(true)
    expect(secrets[0]?.toString()).toBe("[secret]")
    await expect(secrets[0]?.use(() => 1)).rejects.toThrow(/already used/)
    await session.close()
  })

  it("wipes the setup secrets when it cannot open", async () => {
    const { setup, secrets, provider, fake } = build({ masterPassword: "wrong password" })
    await expect(provider.open(setup, signal())).rejects.toThrow(/master password/)
    expect(secrets.every((secret) => secret.spent || secret.length === 0)).toBe(true)
    expect(fake.loginCount).toBe(1)
  })

  it.each([
    ["http://vault.lab.local", /https/],
    ["https://user:pass@vault.lab.local", /user name/],
    ["https://vault.lab.local/?query=1", /query/],
    ["https://vault.lab.local/#part", /query/],
    ["not a url", /not valid/],
  ])("refuses the server %s", async (server, message) => {
    const { setup, secrets, provider, fake } = build({ server })
    await expect(provider.open(setup, signal())).rejects.toThrow(message)
    expect(secrets.every((secret) => secret.spent)).toBe(true)
    expect(fake.requests).toEqual([])
  })

  it.each([
    ["organization.11111111-1111-1111-1111-111111111111", /personal API key/],
    ["user.not-a-uuid", /personal API key/],
    ["", /personal API key/],
  ])("refuses the client id %s", async (clientId, message) => {
    const { setup, provider, fake } = build({ clientId })
    await expect(provider.open(setup, signal())).rejects.toThrow(message)
    expect(fake.requests).toEqual([])
  })

  it("refuses a missing or empty secret", async () => {
    const missing = build({ withoutClientSecret: true })
    await expect(missing.provider.open(missing.setup, signal())).rejects.toThrow(/missing/)
    const empty = build({ clientSecret: "" })
    await expect(empty.provider.open(empty.setup, signal())).rejects.toThrow(/empty/)
    const noPassword = build({ withoutMasterPassword: true })
    await expect(noPassword.provider.open(noPassword.setup, signal())).rejects.toThrow(/missing/)
    const emptyPassword = build({ masterPassword: "" })
    await expect(emptyPassword.provider.open(emptyPassword.setup, signal())).rejects.toThrow(
      /empty/,
    )
  })

  it("takes the Bitwarden cloud API and identity hosts from the server", async () => {
    const data = fixture("pbkdf2")
    const answers = new Map<string, string>()
    const transport: Transport = {
      async request(request) {
        answers.set(request.url.href, "")
        return { status: 500, body: encoder.encode("{}") }
      },
    }
    const provider = bitwardenProvider({
      transport,
      secret: (bytes) => VAULT_KIT.secret(bytes),
      now: () => 1_700_000_000_000,
    })
    const setup = (server: string): VaultSetup => ({
      text: { server, client_id: data.plaintext.account.clientId },
      secrets: {
        client_secret: VAULT_KIT.secret(encoder.encode(data.plaintext.account.clientSecret)),
        master_password: VAULT_KIT.secret(encoder.encode(data.plaintext.account.masterPassword)),
      },
    })
    await expect(provider.open(setup("https://vault.bitwarden.com"), signal())).rejects.toThrow(
      /server failed/,
    )
    expect([...answers.keys()]).toEqual(["https://identity.bitwarden.com/connect/token"])
    answers.clear()
    await expect(provider.open(setup("https://vault.bitwarden.eu"), signal())).rejects.toThrow(
      /server failed/,
    )
    expect([...answers.keys()]).toEqual(["https://identity.bitwarden.eu/connect/token"])
    answers.clear()
    await expect(
      provider.open(setup("https://vault.example.test/bitwarden"), signal()),
    ).rejects.toThrow(/server failed/)
    expect([...answers.keys()]).toEqual([
      "https://vault.example.test/bitwarden/identity/connect/token",
    ])
  })
})

describe("session keys", () => {
  it("wipes the master key and the client secret", () => {
    const clientSecret = encoder.encode("secret")
    const masterKey = new Uint8Array(32).fill(7)
    const keys = new SessionKeys(clientSecret)
    keys.adoptMasterKey(masterKey)
    expect(keys.clientSecret).toBe(clientSecret)
    expect(keys.masterKey).toBe(masterKey)
    keys.wipe()
    expect(clientSecret.every((byte) => byte === 0)).toBe(true)
    expect(masterKey.every((byte) => byte === 0)).toBe(true)
    expect(() => keys.clientSecret).toThrow()
    expect(() => keys.masterKey).toThrow()
  })

  it("refuses a master key of the wrong length", () => {
    const keys = new SessionKeys(encoder.encode("secret"))
    expect(() => keys.adoptMasterKey(new Uint8Array(16))).toThrow(/32 bytes/)
  })
})
