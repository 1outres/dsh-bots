import { generateKeyPairSync } from "node:crypto"

export const ORG_ID = "338b83f9-9e70-4cf8-b97e-962dcc393400"
export const COLLECTION_ID = "44ce0b04-307c-4d2f-889e-ba1ea77978cf"

export function baseItem({
  type = 1,
  name,
  notes = null,
  reprompt = 0,
  organizationId = null,
  collectionIds = null,
}) {
  return {
    organizationId,
    collectionIds,
    folderId: null,
    type,
    name,
    notes,
    favorite: false,
    reprompt,
    fields: [],
    passwordHistory: [],
  }
}

export function loginItem(values, options = {}) {
  const item = baseItem({
    name: values.name,
    notes: options.notes ?? null,
    reprompt: options.reprompt ?? 0,
    organizationId: options.organizationId ?? null,
    collectionIds: options.collectionIds ?? null,
  })
  item.login = {
    uris: (values.uris ?? [values.uri]).filter(Boolean).map((uri) => ({ match: null, uri })),
    username: values.username ?? null,
    password: values.password ?? null,
    totp: values.totp ?? null,
    fido2Credentials: options.fido2Credentials ?? null,
  }
  return item
}

export function makePasskey(credentialId, { rpId, userHandle, counter, userName }) {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" })
  return {
    credentialId,
    keyType: "public-key",
    keyAlgorithm: "ECDSA",
    keyCurve: "P-256",
    keyValue: pkcs8.toString("base64url"),
    rpId,
    rpName: rpId,
    userHandle,
    userName,
    counter,
    discoverable: true,
    creationDate: new Date().toISOString(),
  }
}
