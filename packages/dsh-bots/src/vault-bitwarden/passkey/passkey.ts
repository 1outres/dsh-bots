import { decryptAesCbc } from "../crypto/aes-cbc"
import { decodeBase64UrlBytes } from "../crypto/base64-bytes"
import { parseAesCbcEncString } from "../crypto/enc-string"
import { base64UrlFromText, guidFromText, metadataBase64Url, metadataText } from "../vault/metadata"
import type { CipherRecord, PasskeyRecord } from "../vault/read"
import { textValue } from "../vault/text"

const NO_PASSKEY = "this login has no passkey this provider can use"

export interface PasskeyShape {
  readonly rpId: string
}

function shapeOf(credential: PasskeyRecord | undefined, key: Uint8Array): PasskeyShape {
  if (credential === undefined) throw new Error(NO_PASSKEY)
  if (credential.keyType === undefined || credential.keyAlgorithm === undefined) {
    throw new Error(NO_PASSKEY)
  }
  if (credential.keyCurve === undefined || credential.rpId === undefined) {
    throw new Error(NO_PASSKEY)
  }
  if (textValue(credential.keyType, key) !== "public-key") throw new Error(NO_PASSKEY)
  if (textValue(credential.keyAlgorithm, key) !== "ECDSA") throw new Error(NO_PASSKEY)
  if (textValue(credential.keyCurve, key) !== "P-256") throw new Error(NO_PASSKEY)
  const rpId = textValue(credential.rpId, key)
  if (rpId === "") throw new Error(NO_PASSKEY)
  return { rpId }
}

export function passkeyShape(cipher: CipherRecord, key: Uint8Array): PasskeyShape | undefined {
  try {
    return shapeOf(cipher.login?.fido2Credentials[0], key)
  } catch {
    return undefined
  }
}

export interface PasskeyValue extends PasskeyShape {
  readonly credentialId: Uint8Array
  readonly userHandle?: Uint8Array
  readonly signCount: number
  readonly privateKeyDer: Uint8Array
}

function signCountOf(counter: string | undefined): number {
  if (counter === undefined || !/^[0-9]+$/.test(counter)) throw new Error(NO_PASSKEY)
  const count = Number.parseInt(counter, 10)
  if (!Number.isSafeInteger(count)) throw new Error(NO_PASSKEY)
  return count
}

function privateKeyDerOf(encrypted: string, key: Uint8Array): Uint8Array {
  const base64Url = decryptAesCbc(parseAesCbcEncString(encrypted), key)
  try {
    return decodeBase64UrlBytes(base64Url)
  } finally {
    base64Url.fill(0)
  }
}

export function passkeyValue(cipher: CipherRecord, key: Uint8Array): PasskeyValue {
  const credential = cipher.login?.fido2Credentials[0]
  const shape = shapeOf(credential, key)
  if (credential?.credentialId === undefined || credential.keyValue === undefined) {
    throw new Error(NO_PASSKEY)
  }
  if (credential.counter === undefined) throw new Error(NO_PASSKEY)
  const credentialIdBytes = decryptAesCbc(parseAesCbcEncString(credential.credentialId), key)
  const credentialIdText = metadataText(credentialIdBytes)
  const credentialId = credentialIdText.startsWith("b64.")
    ? base64UrlFromText(credentialIdText.slice(4))
    : guidFromText(credentialIdText)
  const privateKeyDer = privateKeyDerOf(credential.keyValue, key)
  try {
    if (privateKeyDer.length === 0) throw new Error(NO_PASSKEY)
    let userHandle: Uint8Array | undefined
    if (credential.userHandle !== undefined) {
      const handleBytes = decryptAesCbc(parseAesCbcEncString(credential.userHandle), key)
      if (handleBytes.length > 0) userHandle = metadataBase64Url(handleBytes)
      else handleBytes.fill(0)
    }
    return {
      rpId: shape.rpId,
      credentialId,
      userHandle,
      signCount: signCountOf(textValue(credential.counter, key)),
      privateKeyDer,
    }
  } catch (error) {
    privateKeyDer.fill(0)
    throw error
  }
}
