import { type SecretBytes, VAULT_KIT, type VaultItemSummary } from "@loutres/dsh-bot-core"
import { describe, expect, it, vi } from "vitest"
import { serverEndpoints } from "../../src/vault-bitwarden/server/urls"
import { createBitwardenSession } from "../../src/vault-bitwarden/session"
import { FakeBitwardenServer } from "./support/fake-server"
import { type Fixture, fixture, itemOf } from "./support/fixtures"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const signal = () => new AbortController().signal
const AT = 1_700_000_000_000

interface RawCipher {
  id: string
  organizationId?: string | null
  login?: {
    uris?: { uri: string; uriChecksum?: string }[]
    fido2Credentials?:
      | { keyType?: string; keyAlgorithm?: string; keyCurve?: string; rpId?: string }[]
      | null
  } | null
}

interface Opened {
  readonly data: Fixture
  readonly fake: FakeBitwardenServer
  readonly session: ReturnType<typeof createBitwardenSession>
}

function open(name: "pbkdf2" | "argon2id", options: { now?: () => number } = {}): Opened {
  const data = fixture(name)
  const fake = new FakeBitwardenServer(data)
  const session = createBitwardenSession({
    server: serverEndpoints(data.server),
    clientId: data.plaintext.account.clientId,
    clientSecret: encoder.encode(data.plaintext.account.clientSecret),
    masterPassword: encoder.encode(data.plaintext.account.masterPassword),
    transport: fake,
    secret: (bytes) => VAULT_KIT.secret(bytes),
    now: options.now ?? (() => AT),
  })
  return { data, fake, session }
}

async function opened(name: "pbkdf2" | "argon2id", options: { now?: () => number } = {}) {
  const openedSession = open(name, options)
  await openedSession.session.open(signal())
  return openedSession
}

async function secretText(secret: SecretBytes): Promise<string> {
  return secret.use((bytes) => decoder.decode(bytes))
}

const find = (items: readonly VaultItemSummary[], title: string): VaultItemSummary => {
  const found = items.find((item) => item.title === title)
  if (found === undefined) throw new Error(`no item ${title}`)
  return found
}

describe.each(["pbkdf2", "argon2id"] as const)("%s vault", (name) => {
  it("lists only the logins the bot may use", async () => {
    const { data, session } = await opened(name)
    const items = await session.listItems(signal())
    const titles = items.map((item) => item.title).sort()
    const expected = Object.values(data.plaintext.items)
      .filter((item) => item.type === 1 && !item.deleted && item.reprompt !== 1)
      .map((item) => item.name)
      .sort()
    expect(titles).toEqual(expected)
    await session.close()
  })

  it("offers the password, the username, the one-time code and the passkey", async () => {
    const { data, session } = await opened(name)
    const items = await session.listItems(signal())
    const basicKey = name === "pbkdf2" ? "loginBasic" : "argon2Login"
    const basic = find(items, itemOf(data, basicKey).name)
    expect(basic.fields.map((field) => field.id)).toEqual(["username", "password"])
    expect(basic.fields.map((field) => field.kind)).toEqual(["username", "password"])
    expect(basic.websites).toEqual(itemOf(data, basicKey).login?.uris)
    expect(basic.username).toBe(itemOf(data, basicKey).login?.username)
    expect(basic.vaultId).toBe("personal")
    expect(basic.vaultName).toBe("Personal")
    const revision = data.cipher(itemOf(data, basicKey).id).revisionDate as string
    expect(basic.updatedAt).toBe(Date.parse(revision))
    if (name === "pbkdf2") {
      const otp = find(items, itemOf(data, "totpRaw").name)
      expect(otp.fields.map((field) => field.id)).toEqual(["username", "password", "totp"])
      const passkey = find(items, itemOf(data, "passkeyGuid").name)
      expect(passkey.fields.map((field) => field.id)).toEqual(["username", "password", "passkey"])
      const org = find(items, itemOf(data, "orgLogin").name)
      expect(org.vaultId).toBe(data.plaintext.organization.id)
      expect(org.vaultName).toBe(data.plaintext.organization.name)
      const legacy = find(items, itemOf(data, "legacyLogin").name)
      expect(legacy.username).toBe("legacy@example.test")
    }
    await session.close()
  })

  it("reads one item by its ids", async () => {
    const { data, session } = await opened(name)
    const item = itemOf(data, name === "pbkdf2" ? "loginBasic" : "argon2Login")
    const summary = await session.item({ vaultId: "personal", itemId: item.id }, signal())
    expect(summary?.title).toBe(item.name)
    expect(summary?.username).toBe(item.login?.username ?? undefined)
    const other = itemOf(data, name === "pbkdf2" ? "loginBasic" : "argon2Login")
    expect(
      await session.item(
        { vaultId: data.plaintext.organization?.id ?? "another", itemId: other.id },
        signal(),
      ),
    ).toBeUndefined()
    await session.close()
  })

  it("identifies the account", async () => {
    const { data, session } = await opened(name)
    expect(await session.identify(signal())).toEqual({
      subject: `https://vault.lab.local/identity#${data.plaintext.account.userId}`,
      label: `${data.plaintext.account.email} (vault.lab.local)`,
    })
    await session.close()
  })
})

describe("item lookup", () => {
  it.each([
    "f983609b-81b2-4d16-8515-727197c53149",
    "c64873bf-0a55-42ad-bd05-4eb7eede9a27",
    "66f478c7-a45c-4474-847c-1bb36281cde3",
    "b5f2ed5e-9bea-4713-8f55-af2818a6a74a",
  ])("answers undefined for an item the bot may not use: %s", async (itemId) => {
    const { session } = await opened("pbkdf2")
    expect(await session.item({ vaultId: "personal", itemId }, signal())).toBeUndefined()
    await session.close()
  })

  it("answers undefined for a malformed id", async () => {
    const { session } = await opened("pbkdf2")
    expect(
      await session.item({ vaultId: "personal", itemId: "../profile" }, signal()),
    ).toBeUndefined()
    expect(await session.item({ vaultId: "personal", itemId: "x" }, signal())).toBeUndefined()
    expect(await session.item({ vaultId: "not-a-vault", itemId: "x" }, signal())).toBeUndefined()
    await session.close()
  })

  it("refuses a value when the server sends another item", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    const other = itemOf(data, "nonAscii")
    fake.cipherAnswers.set(item.id, { ...data.cipher(item.id), id: other.id })
    await expect(
      session.reveal(
        { vaultId: "personal", itemId: item.id, fieldId: "password", kind: "password" },
        signal(),
      ),
    ).rejects.toThrow(/not found/)
    await session.close()
  })

  it("answers undefined when the server sends another item", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    const other = itemOf(data, "nonAscii")
    fake.cipherAnswers.set(item.id, { ...data.cipher(item.id), id: other.id })
    expect(await session.item({ vaultId: "personal", itemId: item.id }, signal())).toBeUndefined()
    await session.close()
  })

  it("answers undefined when the server moves the item to another vault", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    fake.cipherAnswers.set(item.id, {
      ...data.cipher(item.id),
      organizationId: data.plaintext.organization.id,
    })
    expect(await session.item({ vaultId: "personal", itemId: item.id }, signal())).toBeUndefined()
    await session.close()
  })

  it("answers undefined when the server does not have the item", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    await session.close()
    const other = open("pbkdf2")
    await other.session.open(signal())
    other.fake.cipherProblem = { status: 404, body: { error: "not found" } }
    expect(
      await other.session.item({ vaultId: "personal", itemId: item.id }, signal()),
    ).toBeUndefined()
    await other.session.close()
  })
})

describe("the website checksum", () => {
  const swapChecksum = (data: Fixture, fake: FakeBitwardenServer, id: string, sync: boolean) => {
    const source = data.cipher(id) as unknown as RawCipher
    const uris = source.login?.uris ?? []
    if (uris.length < 2) throw new Error("the fixture needs two URIs")
    if (sync) {
      const answer = JSON.parse(JSON.stringify(fake.fixture.sync)) as unknown as {
        ciphers: RawCipher[]
      }
      const cipher = answer.ciphers.find((each) => each.id === id)
      if (cipher?.login?.uris?.[0] !== undefined) {
        cipher.login.uris[0].uriChecksum = uris[1]?.uriChecksum
      }
      fake.syncAnswer = answer as unknown as Readonly<Record<string, unknown>>
      return
    }
    const answer = JSON.parse(JSON.stringify(source)) as RawCipher
    if (answer.login?.uris?.[0] !== undefined) {
      answer.login.uris[0].uriChecksum = uris[1]?.uriChecksum
    }
    fake.cipherAnswers.set(id, answer as unknown as Readonly<Record<string, unknown>>)
  }

  it("drops a website whose checksum does not match", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    swapChecksum(data, fake, item.id, true)
    const listed = find(await session.listItems(signal()), item.name)
    expect(listed.websites).toEqual(["https://www.example.test/signin"])
    swapChecksum(data, fake, item.id, false)
    const single = await session.item({ vaultId: "personal", itemId: item.id }, signal())
    expect(single?.websites).toEqual(["https://www.example.test/signin"])
    await session.close()
  })

  it("drops a website that has no checksum", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    const answer = JSON.parse(JSON.stringify(data.cipher(item.id))) as RawCipher
    if (answer.login?.uris?.[0] !== undefined) delete answer.login.uris[0].uriChecksum
    fake.cipherAnswers.set(item.id, answer as unknown as Readonly<Record<string, unknown>>)
    const single = await session.item({ vaultId: "personal", itemId: item.id }, signal())
    expect(single?.websites).toEqual(["https://www.example.test/signin"])
    await session.close()
  })
})

describe("reveal", () => {
  it.each(["pbkdf2", "argon2id"] as const)("reads the password of %s", async (name) => {
    const { data, session } = await opened(name)
    const item = itemOf(data, name === "pbkdf2" ? "loginBasic" : "argon2Login")
    const secret = await session.reveal(
      { vaultId: "personal", itemId: item.id, fieldId: "password", kind: "password" },
      signal(),
    )
    expect(await secretText(secret)).toBe(item.login?.password)
    expect(secret.toString()).toBe("[secret]")
    expect(secret.spent).toBe(true)
    await session.close()
  })

  it("reads a password with characters outside ASCII", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "nonAscii")
    const secret = await session.reveal(
      { vaultId: "personal", itemId: item.id, fieldId: "password", kind: "password" },
      signal(),
    )
    expect(await secretText(secret)).toBe('pä$$ wörd"`§')
    await session.close()
  })

  it("reads the password of an item without its own key and of an organization item", async () => {
    const { data, session } = await opened("pbkdf2")
    for (const key of ["legacyLogin", "orgLogin"]) {
      const item = itemOf(data, key)
      const secret = await session.reveal(
        {
          vaultId: item.vaultId,
          itemId: item.id,
          fieldId: "password",
          kind: "password",
        },
        signal(),
      )
      expect(await secretText(secret)).toBe(item.login?.password)
    }
    await session.close()
  })

  it.each([
    ["totpRaw", "324550"],
    ["totpOtpAuth", "71205722"],
    ["totpSteam", "2KM2P"],
    ["orgLogin", "324550"],
  ])("calculates the one-time code of %s", async (key, expected) => {
    const { data, session } = await opened("pbkdf2", { now: () => AT })
    const item = itemOf(data, key)
    const secret = await session.reveal(
      { vaultId: item.vaultId, itemId: item.id, fieldId: "totp", kind: "otp" },
      signal(),
    )
    expect(await secretText(secret)).toBe(expected)
    await session.close()
  })

  it("refuses a field the item does not have", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    const ref = { vaultId: "personal", itemId: item.id, fieldId: "totp", kind: "otp" as const }
    await expect(session.reveal(ref, signal())).rejects.toThrow()
    await expect(
      session.reveal({ ...ref, fieldId: "password", kind: "otp" }, signal()),
    ).rejects.toThrow()
    await expect(
      session.reveal({ ...ref, fieldId: "passkey", kind: "passkey" }, signal()),
    ).rejects.toThrow()
    await session.close()
  })

  it("refuses an item it may not use", async () => {
    const { data, session } = await opened("pbkdf2")
    for (const key of ["trashed", "reprompt", "note", "card"]) {
      const item = itemOf(data, key)
      await expect(
        session.reveal(
          { vaultId: "personal", itemId: item.id, fieldId: "password", kind: "password" },
          signal(),
        ),
      ).rejects.toThrow()
    }
    await session.close()
  })

  it("never puts the value in the error", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "note")
    const error = await session
      .reveal(
        { vaultId: "personal", itemId: item.id, fieldId: "password", kind: "password" },
        signal(),
      )
      .then(
        () => undefined,
        (thrown: unknown) => thrown as Error,
      )
    if (!(error instanceof Error)) throw new Error("no error")
    expect(error.message).not.toContain(item.login?.password ?? "unused")
    await session.close()
  })
})

describe("passkeys", () => {
  it("reads a passkey whose credential id is a GUID", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "passkeyGuid")
    const credential = item.login?.fido2Credentials?.[0]
    if (credential === undefined) throw new Error("the fixture has no passkey")
    const passkey = await session.passkey?.(
      { vaultId: "personal", itemId: item.id, fieldId: "passkey", kind: "passkey" },
      signal(),
    )
    if (passkey === undefined) throw new Error("no passkey method")
    expect(passkey.rpId).toBe(credential.rpId)
    expect(Buffer.from(passkey.credentialId).toString("hex")).toBe(
      credential.credentialId.replace(/-/g, ""),
    )
    expect(Buffer.from(passkey.userHandle ?? new Uint8Array()).toString("utf8")).toBe(
      "fixture-user-guid",
    )
    expect(passkey.signCount).toBe(7)
    const der = await passkey.privateKey.use((bytes) => new Uint8Array(bytes))
    expect(Buffer.from(der).toString("hex")).toBe(credential.keyValueDerHex)
    await session.close()
  })

  it("never turns the private key into text", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "passkeyGuid")
    const credential = item.login?.fido2Credentials?.[0]
    if (credential === undefined) throw new Error("the fixture has no passkey")
    const decode = vi.spyOn(TextDecoder.prototype, "decode")
    try {
      const passkey = await session.passkey?.(
        { vaultId: "personal", itemId: item.id, fieldId: "passkey", kind: "passkey" },
        signal(),
      )
      if (passkey === undefined) throw new Error("no passkey method")
      const texts = decode.mock.results.map((result) => String(result.value))
      expect(texts.some((text) => text.includes(credential.keyValue.slice(0, 40)))).toBe(false)
    } finally {
      decode.mockRestore()
      await session.close()
    }
  })
  it("reads a passkey whose credential id is base64url", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "passkeyB64")
    const credential = item.login?.fido2Credentials?.[0]
    if (credential === undefined) throw new Error("the fixture has no passkey")
    const passkey = await session.passkey?.(
      { vaultId: "personal", itemId: item.id, fieldId: "passkey", kind: "passkey" },
      signal(),
    )
    if (passkey === undefined) throw new Error("no passkey method")
    expect(Buffer.from(passkey.credentialId).toString("utf8")).toBe(
      "fixture-credential-b64-32-bytes!!",
    )
    expect(Buffer.from(passkey.userHandle ?? new Uint8Array()).toString("utf8")).toBe(
      "fixture-user-b64",
    )
    expect(passkey.signCount).toBe(11)
    await session.close()
  })

  it("refuses an item without a passkey", async () => {
    const { data, session } = await opened("pbkdf2")
    const item = itemOf(data, "loginBasic")
    const passkey = session.passkey
    if (passkey === undefined) throw new Error("no passkey method")
    await expect(
      passkey.call(
        session,
        { vaultId: "personal", itemId: item.id, fieldId: "passkey", kind: "passkey" },
        signal(),
      ),
    ).rejects.toThrow()
    await session.close()
  })

  it("does not offer a passkey whose key is a form it cannot use", async () => {
    const { data, fake, session } = await opened("pbkdf2")
    const item = itemOf(data, "passkeyGuid")
    const answer = JSON.parse(JSON.stringify(data.cipher(item.id))) as RawCipher
    const credential = answer.login?.fido2Credentials?.[0]
    if (credential === undefined) throw new Error("the fixture has no passkey")
    const curve = credential.keyCurve
    credential.keyCurve = credential.rpId
    const sync = JSON.parse(JSON.stringify(fake.fixture.sync)) as unknown as {
      ciphers: RawCipher[]
    }
    const entry = sync.ciphers.find((cipher) => cipher.id === item.id)
    if (entry?.login?.fido2Credentials?.[0] !== undefined) {
      entry.login.fido2Credentials[0].keyCurve = curve === undefined ? undefined : credential.rpId
    }
    fake.syncAnswer = sync as unknown as Readonly<Record<string, unknown>>
    fake.cipherAnswers.set(item.id, answer as unknown as Readonly<Record<string, unknown>>)
    const listed = find(await session.listItems(signal()), item.name)
    expect(listed.fields.map((field) => field.id)).toEqual(["username", "password"])
    const passkey = session.passkey
    if (passkey === undefined) throw new Error("no passkey method")
    await expect(
      passkey.call(
        session,
        { vaultId: "personal", itemId: item.id, fieldId: "passkey", kind: "passkey" },
        signal(),
      ),
    ).rejects.toThrow()
    await session.close()
  })
})

describe("a closed session", () => {
  it("answers nothing", async () => {
    const { session } = await opened("pbkdf2")
    await session.close()
    await expect(session.listItems(signal())).rejects.toThrow(/closed/)
  })
})
