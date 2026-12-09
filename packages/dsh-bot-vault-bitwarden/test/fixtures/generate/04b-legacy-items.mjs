import { passwordLogin } from "./support/api.mjs"
import { decryptType2, deriveMasterKey, encryptType2, stretchMasterKey } from "./support/crypto.mjs"
import { postJson } from "./support/http.mjs"
import { readState, writeState } from "./support/state.mjs"
import { accounts, legacyValues, server } from "./values.mjs"

const account = accounts.pbkdf2
const state = readState()
const { token } = await passwordLogin(
  account,
  "0f9a3f5c-2f0a-4b1c-9d6e-7a8b9c0d1e2f",
  "fixture device",
)
const masterKey = await deriveMasterKey(account.password, account.email, account.kdf)
const stretched = stretchMasterKey(masterKey)
const userKey = decryptType2(token.Key, stretched.enc, stretched.mac)
const enc = userKey.subarray(0, 32)
const mac = userKey.subarray(32)
const encrypt = (text) => (text == null ? null : encryptType2(Buffer.from(text, "utf8"), enc, mac))

const headers = {
  authorization: `Bearer ${token.access_token}`,
  "content-type": "application/json; charset=utf-8",
  accept: "application/json",
  "device-type": "25",
  "bitwarden-client-name": "cli",
  "bitwarden-client-version": "2026.11.1",
}

const login = {
  type: 1,
  name: encrypt(legacyValues.login.name),
  notes: null,
  favorite: false,
  reprompt: 0,
  organizationId: null,
  folderId: null,
  collectionIds: null,
  encryptedFor: state.accounts.pbkdf2.id,
  encryptedByKeyId: null,
  key: null,
  login: {
    username: encrypt(legacyValues.login.username),
    password: encrypt(legacyValues.login.password),
    totp: encrypt(legacyValues.login.totp),
    uris: [{ match: null, uri: encrypt(legacyValues.login.uri) }],
    fido2Credentials: null,
  },
  fields: [],
  passwordHistory: [],
}

const note = {
  type: 2,
  name: encrypt(legacyValues.note.name),
  notes: encrypt(legacyValues.note.notes),
  favorite: false,
  reprompt: 0,
  organizationId: null,
  folderId: null,
  collectionIds: null,
  encryptedFor: state.accounts.pbkdf2.id,
  encryptedByKeyId: null,
  key: null,
  secureNote: { type: 0 },
  fields: [],
  passwordHistory: [],
}

for (const [key, body] of [
  ["legacyLogin", login],
  ["legacyNote", note],
]) {
  const response = await postJson(`${server}/api/ciphers`, body, headers)
  if (response.status !== 200) throw new Error(`create cipher: ${response.status} ${response.text}`)
  const created = JSON.parse(response.text)
  state.items.pbkdf2[key] = created.id
  console.log(key, created.id, "item key:", created.key)
}

writeState(state)
