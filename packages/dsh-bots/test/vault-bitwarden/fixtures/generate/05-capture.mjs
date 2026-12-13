import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { deriveMasterKey, deviceIdentifierFromClientSecret } from "./support/crypto.mjs"
import { formBody, getJson, request } from "./support/http.mjs"
import { readState } from "./support/state.mjs"
import {
  decryptField,
  organizationKeys,
  privateKeyDer,
  userKeyFromToken,
  vaultKey,
} from "./support/vault.mjs"
import {
  accounts,
  itemValues,
  legacyValues,
  organization as organizationValues,
  server,
} from "./values.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const fixturesRoot = join(here, "..")

const cli = {
  userAgent: "Bitwarden_CLI/2026.11.1 (LINUX)",
  clientName: "cli",
  clientVersion: "2026.11.1",
  deviceType: 25,
  deviceName: "dsh-bots",
}

function baseHeaders() {
  return {
    accept: "application/json",
    "user-agent": cli.userAgent,
    "bitwarden-client-name": cli.clientName,
    "bitwarden-client-version": cli.clientVersion,
    "device-type": String(cli.deviceType),
  }
}

function recorder() {
  const entries = []
  return {
    entries,
    add(entry) {
      entries.push(entry)
    },
  }
}

function recordHeaders(headers) {
  return Object.entries(headers).map(([key, value]) => {
    if (key === "authorization") return `${key}: <access token>`
    return `${key}: ${value}`
  })
}

async function tokenRequest(credentials) {
  const headers = {
    ...baseHeaders(),
    "content-type": "application/x-www-form-urlencoded; charset=utf-8",
  }
  const fields = {
    scope: "api",
    client_id: credentials.clientId,
    deviceType: cli.deviceType,
    deviceIdentifier: credentials.deviceIdentifier,
    deviceName: cli.deviceName,
    grant_type: "client_credentials",
    client_secret: credentials.clientSecret,
  }
  const response = await request({
    method: "POST",
    url: `${server}/identity/connect/token`,
    headers,
    body: formBody(fields),
  })
  return { response, headers, fieldNames: Object.keys(fields) }
}

function redactToken(text) {
  const token = JSON.parse(text)
  token.access_token = "redacted"
  token.refresh_token = "redacted"
  return token
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function expectedFor(key) {
  const all = { ...itemValues, legacyLogin: legacyValues.login, legacyNote: legacyValues.note }
  const value = all[key]
  if (!value) throw new Error(`no expected values for ${key}`)
  return value
}

function checkDecryption(key, decrypted, expected) {
  const problems = []
  if (decrypted.name !== expected.name) problems.push(`name ${decrypted.name}`)
  if (expected.username && decrypted.login?.username !== expected.username) {
    problems.push(`username ${decrypted.login?.username}`)
  }
  if (expected.password && decrypted.login?.password !== expected.password) {
    problems.push(`password ${decrypted.login?.password}`)
  }
  if (expected.totp && decrypted.login?.totp !== expected.totp)
    problems.push(`totp ${decrypted.login?.totp}`)
  if (expected.notes && decrypted.notes !== expected.notes)
    problems.push(`notes ${decrypted.notes}`)
  if (expected.uri && !(decrypted.login?.uris ?? []).includes(expected.uri)) {
    problems.push(`uri ${JSON.stringify(decrypted.login?.uris)}`)
  }
  if (expected.uris && JSON.stringify(decrypted.login?.uris) !== JSON.stringify(expected.uris)) {
    problems.push(`uris ${JSON.stringify(decrypted.login?.uris)}`)
  }
  if (problems.length > 0)
    throw new Error(`${key} does not decrypt to the expected values: ${problems.join(", ")}`)
}

function decryptPasskeys(credentials, key) {
  if (!credentials) return null
  return credentials.map((credential) => {
    const result = {}
    for (const [name, value] of Object.entries(credential)) {
      result[name] =
        typeof value === "string" && value.startsWith("2.") ? decryptField(value, key) : value
    }
    return result
  })
}

function encStringTypes(value, found = new Map(), path = "$") {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      encStringTypes(entry, found, `${path}[${index}]`)
    })
    return found
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) encStringTypes(entry, found, `${path}.${key}`)
    return found
  }
  if (typeof value === "string" && /^\d+\./.test(value)) {
    const type = Number(value.slice(0, value.indexOf(".")))
    const entry = found.get(type) ?? { count: 0, paths: [] }
    entry.count += 1
    if (entry.paths.length < 5) entry.paths.push(path)
    found.set(type, entry)
  }
  return found
}

function containsPlaintext(text, needles) {
  return needles.filter((needle) => needle && needle.length > 3 && text.includes(needle))
}

async function capture(account) {
  const state = readState()
  const credentials = state.credentials[account.dir]
  const deviceIdentifier = deviceIdentifierFromClientSecret(credentials.clientSecret)
  const out = join(fixturesRoot, account.dir)
  const requests = recorder()
  const clientId = credentials.clientId

  const token = await tokenRequest({
    clientId,
    clientSecret: credentials.clientSecret,
    deviceIdentifier,
  })
  if (token.response.status !== 200) {
    throw new Error(`token request failed: ${token.response.status} ${token.response.text}`)
  }
  const tokenJson = redactToken(token.response.text)
  writeJson(join(out, "token.json"), tokenJson)
  requests.add({
    method: "POST",
    path: "/identity/connect/token",
    headers: recordHeaders(token.headers),
    body: `form fields: ${token.fieldNames.join(", ")}`,
  })

  const tokenFields = JSON.parse(token.response.text)
  for (const field of ["Kdf", "KdfIterations", "Key", "PrivateKey"]) {
    if (tokenFields[field] === undefined || tokenFields[field] === null) {
      throw new Error(`token response has no ${field}`)
    }
  }

  const apiHeaders = { ...baseHeaders(), authorization: `Bearer ${tokenFields.access_token}` }
  const profileResponse = await getJson(`${server}/api/accounts/profile`, apiHeaders)
  if (profileResponse.status !== 200) throw new Error(`profile failed: ${profileResponse.status}`)
  const profile = JSON.parse(profileResponse.text)
  writeJson(join(out, "profile.json"), profile)
  requests.add({ method: "GET", path: "/api/accounts/profile", headers: recordHeaders(apiHeaders) })

  const syncResponse = await getJson(`${server}/api/sync?excludeDomains=true`, apiHeaders)
  if (syncResponse.status !== 200) throw new Error(`sync failed: ${syncResponse.status}`)
  const sync = JSON.parse(syncResponse.text)
  writeJson(join(out, "sync.json"), sync)
  requests.add({
    method: "GET",
    path: "/api/sync?excludeDomains=true",
    headers: recordHeaders(apiHeaders),
  })

  const masterKey = await deriveMasterKey(account.password, account.email, account.kdf)
  const userKey = userKeyFromToken(tokenFields, masterKey)
  const userPrivateKey = privateKeyDer(tokenFields, userKey)
  const organizations = organizationKeys(profile, userPrivateKey)

  const items = {}
  const cipherKeys = {}
  const decryptedAll = []

  for (const [key, id] of Object.entries(state.items[account.dir])) {
    const response = await getJson(`${server}/api/ciphers/${id}`, apiHeaders)
    if (response.status !== 200) throw new Error(`cipher ${id} failed: ${response.status}`)
    const cipher = JSON.parse(response.text)
    writeJson(join(out, "ciphers", `${id}.json`), cipher)
    requests.add({ method: "GET", path: `/api/ciphers/${id}`, headers: recordHeaders(apiHeaders) })

    const itemKey = vaultKey({ cipher, userKey, organizations })
    const decrypted = {
      name: decryptField(cipher.name, itemKey),
      notes: decryptField(cipher.notes, itemKey),
      login: cipher.login
        ? {
            username: decryptField(cipher.login.username, itemKey),
            password: decryptField(cipher.login.password, itemKey),
            totp: decryptField(cipher.login.totp, itemKey),
            uris: (cipher.login.uris ?? []).map((entry) => decryptField(entry.uri, itemKey)),
            fido2Credentials: decryptPasskeys(cipher.login.fido2Credentials, itemKey),
          }
        : null,
      card: cipher.card
        ? {
            cardholderName: decryptField(cipher.card.cardholderName, itemKey),
            brand: decryptField(cipher.card.brand, itemKey),
            number: decryptField(cipher.card.number, itemKey),
            expMonth: decryptField(cipher.card.expMonth, itemKey),
            expYear: decryptField(cipher.card.expYear, itemKey),
            code: decryptField(cipher.card.code, itemKey),
          }
        : null,
    }
    decryptedAll.push({ key, id, decrypted, cipher })
    cipherKeys[key] = cipher.key != null

    const expected = key === "note" || key === "legacyNote" ? null : expectedFor(key)
    if (expected) checkDecryption(key, decrypted, expected)

    const entry = {
      id,
      type: cipher.type,
      name: decrypted.name,
      reprompt: cipher.reprompt,
      deleted: cipher.deletedDate != null,
      vaultId: cipher.organizationId ?? "personal",
      hasCipherKey: cipher.key != null,
      login: decrypted.login,
      notes: decrypted.notes,
      card: decrypted.card,
    }
    if (entry.login?.fido2Credentials) {
      entry.login.fido2Credentials = entry.login.fido2Credentials.map((passkey) => ({
        ...passkey,
        keyValueDerHex: Buffer.from(passkey.keyValue, "base64url").toString("hex"),
      }))
    }
    items[key] = entry
  }

  const organizationEntry =
    organizations.size === 0
      ? null
      : {
          id: state.organization.id,
          name: profile.organizations.find((entry) => entry.id === state.organization.id)?.name,
          collectionId: state.organization.collectionId,
          collectionName: organizationValues.collection,
        }

  const plaintext = {
    server,
    account: {
      dir: account.dir,
      email: account.email,
      masterPassword: account.password,
      userId: state.accounts[account.dir].id,
      clientId,
      clientSecret: credentials.clientSecret,
      deviceIdentifier,
      deviceName: cli.deviceName,
      deviceType: cli.deviceType,
      kdf: account.kdf,
    },
    organization: organizationEntry,
    items,
    cipherKeys,
  }
  writeJson(join(out, "plaintext.json"), plaintext)

  const syncText = JSON.stringify(sync)
  const needles = [
    account.password,
    credentials.clientSecret,
    ...Object.values(itemValues).flatMap((value) => [
      value.password,
      value.username,
      value.totp,
      value.notes,
    ]),
    ...Object.values(legacyValues).flatMap((value) => [
      value.password,
      value.username,
      value.totp,
      value.notes,
    ]),
  ].filter(Boolean)
  const leaked = containsPlaintext(syncText, needles)

  const types = encStringTypes(sync)
  const report = {
    dir: account.dir,
    kdf: account.kdf,
    tokenHas: Object.fromEntries(
      ["Kdf", "KdfIterations", "KdfMemory", "KdfParallelism", "Key", "PrivateKey"].map((field) => [
        field,
        tokenFields[field] != null,
      ]),
    ),
    encTypes: Object.fromEntries(
      [...types.entries()].map(([type, entry]) => [
        type,
        { count: entry.count, paths: entry.paths },
      ]),
    ),
    syncLeaks: leaked,
    cipherKeys,
    itemCount: Object.keys(items).length,
    organization: organizationEntry,
  }

  const requestsDoc = [
    `# ${account.dir} の HTTP 要求`,
    "",
    "`bw` CLI 2026.11.1 が送る値に合わせた。`deviceName` だけは CLI の代わりに `dsh-bots` を使う。",
    "",
    "## 固定のヘッダー",
    "",
    "| ヘッダー | 値 |",
    "| --- | --- |",
    `| \`User-Agent\` | \`${cli.userAgent}\` |`,
    `| \`Bitwarden-Client-Name\` | \`${cli.clientName}\` |`,
    `| \`Bitwarden-Client-Version\` | \`${cli.clientVersion}\` |`,
    `| \`Device-Type\` | \`${cli.deviceType}\` (LinuxCLI) |`,
    `| \`Accept\` | \`application/json\` |`,
    "",
    "## 要求",
    "",
    ...requests.entries.map((entry) =>
      [
        `### \`${entry.method} ${entry.path}\``,
        "",
        "```",
        ...entry.headers.map((line) => line),
        entry.body ? entry.body : null,
        "```",
        "",
      ]
        .filter((line) => line !== null)
        .join("\n"),
    ),
    "## 値",
    "",
    `- \`client_id\`: \`${clientId}\``,
    `- \`client_secret\`: 秘密のため書かない（\`plaintext.json\` にある）`,
    `- \`deviceIdentifier\`: \`${deviceIdentifier}\`（client_secret を鍵にした HMAC-SHA256 から作った UUID）`,
    `- \`deviceName\`: \`${cli.deviceName}\``,
    `- KDF: \`${JSON.stringify(account.kdf)}\``,
    "",
  ].join("\n")
  writeFileSync(join(out, "requests.md"), requestsDoc)

  return report
}

const reports = []
for (const account of [accounts.pbkdf2, accounts.argon2id]) {
  reports.push(await capture(account))
}
console.log(JSON.stringify(reports, null, 2))
