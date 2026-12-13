import {
  constants,
  createPublicKey,
  generateKeyPairSync,
  publicEncrypt,
  randomBytes,
} from "node:crypto"
import { passwordLogin, profile } from "./support/api.mjs"
import { encryptType2 } from "./support/crypto.mjs"
import { getJson, postJson } from "./support/http.mjs"
import { readState, writeState } from "./support/state.mjs"
import { accounts, organization, server } from "./values.mjs"

const account = accounts.pbkdf2
const { token } = await passwordLogin(
  account,
  "0f9a3f5c-2f0a-4b1c-9d6e-7a8b9c0d1e2f",
  "fixture device",
)
const me = await profile(token.access_token)

const orgKey = randomBytes(64)
const orgEnc = orgKey.subarray(0, 32)
const orgMac = orgKey.subarray(32)
const orgPair = generateKeyPairSync("rsa", { modulusLength: 2048 })
const orgPublicKey = orgPair.publicKey.export({ type: "spki", format: "der" }).toString("base64")
const orgPrivateDer = orgPair.privateKey.export({ type: "pkcs8", format: "der" })

const encryptedOrgKey = publicEncrypt(
  {
    key: createPublicKey({
      key: Buffer.from(me.accountKeys.publicKeyEncryptionKeyPair.publicKey, "base64"),
      format: "der",
      type: "spki",
    }),
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha1",
  },
  orgKey,
)

const headers = {
  authorization: `Bearer ${token.access_token}`,
  "device-type": "25",
  "bitwarden-client-name": "cli",
  "bitwarden-client-version": "2026.11.1",
}
const created = await postJson(
  `${server}/api/organizations`,
  {
    billingEmail: me.email,
    collectionName: encryptType2(Buffer.from(organization.collection, "utf8"), orgEnc, orgMac),
    key: `4.${encryptedOrgKey.toString("base64")}`,
    keys: {
      publicKey: orgPublicKey,
      encryptedPrivateKey: encryptType2(orgPrivateDer, orgEnc, orgMac),
    },
    name: organization.name,
    planType: 0,
  },
  headers,
)
if (created.status !== 200)
  throw new Error(`create organization: ${created.status} ${created.text}`)
const org = JSON.parse(created.text)
const collections = await getJson(`${server}/api/organizations/${org.id}/collections`, headers)
if (collections.status !== 200) throw new Error(`list collections: ${collections.status}`)
const collection = JSON.parse(collections.text).data[0]

const state = readState()
state.organization = { id: org.id, name: organization.name, collectionId: collection.id }
state.items = state.items ?? {}
writeState(state)
console.log(JSON.stringify(state.organization))
