import {
  argon2 as argon2Async,
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  generateKeyPairSync,
  pbkdf2,
  randomBytes,
  timingSafeEqual,
} from "node:crypto"
import { promisify } from "node:util"

const pbkdf2Async = promisify(pbkdf2)

export function pbkdf2sha256(password, salt, iterations, length = 32) {
  return pbkdf2Async(password, salt, iterations, length, "sha256")
}

export function argon2id(password, salt, { memory, iterations, parallelism }, length = 32) {
  return new Promise((resolve, reject) => {
    argon2Async(
      "argon2id",
      {
        message: Buffer.from(password),
        nonce: Buffer.from(salt),
        memory: memory * 1024,
        passes: iterations,
        parallelism,
        tagLength: length,
      },
      (error, key) => (error ? reject(error) : resolve(Buffer.from(key))),
    )
  })
}

export function normalizeEmail(email) {
  return email.trim().toLowerCase()
}

export function sha256(text) {
  return createHash("sha256").update(text).digest()
}

export async function deriveMasterKey(password, email, kdf) {
  if (kdf.algorithm === "pbkdf2") {
    return pbkdf2sha256(password, normalizeEmail(email), kdf.iterations)
  }
  if (kdf.algorithm === "argon2id") {
    return argon2id(password, sha256(normalizeEmail(email)), kdf)
  }
  throw new Error(`unknown kdf ${kdf.algorithm}`)
}

export async function hashMasterPassword(masterPassword, masterKey) {
  const hash = await pbkdf2sha256(masterKey, Buffer.from(masterPassword, "utf8"), 1)
  return hash.toString("base64")
}

export function hkdfExpand(prk, info, length) {
  const hashLen = 32
  if (length > 255 * hashLen) throw new Error("output is too large")
  const infoBytes = Buffer.from(info, "utf8")
  const blocks = []
  let previous = Buffer.alloc(0)
  let counter = 1
  let produced = 0
  while (produced < length) {
    previous = createHmac("sha256", prk)
      .update(previous)
      .update(infoBytes)
      .update(Buffer.from([counter]))
      .digest()
    blocks.push(previous)
    produced += previous.length
    counter += 1
  }
  return Buffer.concat(blocks).subarray(0, length)
}

export function stretchMasterKey(masterKey) {
  return {
    enc: hkdfExpand(masterKey, "enc", 32),
    mac: hkdfExpand(masterKey, "mac", 32),
  }
}

export function encryptType2(plain, encKey, macKey) {
  const iv = randomBytes(16)
  const cipher = createCipheriv("aes-256-cbc", encKey, iv)
  const ct = Buffer.concat([cipher.update(plain), cipher.final()])
  const mac = createHmac("sha256", macKey).update(iv).update(ct).digest()
  return `2.${iv.toString("base64")}|${ct.toString("base64")}|${mac.toString("base64")}`
}

export function decryptType2(encString, encKey, macKey) {
  const [type, rest] = splitEncString(encString)
  if (type !== 2) throw new Error(`unexpected enc type ${type}`)
  const [ivB64, ctB64, macB64] = rest.split("|")
  const iv = Buffer.from(ivB64, "base64")
  const ct = Buffer.from(ctB64, "base64")
  const mac = Buffer.from(macB64, "base64")
  const expected = createHmac("sha256", macKey).update(iv).update(ct).digest()
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) {
    throw new Error("bad mac")
  }
  const decipher = createDecipheriv("aes-256-cbc", encKey, iv)
  return Buffer.concat([decipher.update(ct), decipher.final()])
}

export function splitEncString(encString) {
  const dot = encString.indexOf(".")
  return [Number(encString.slice(0, dot)), encString.slice(dot + 1)]
}

export function generateUserKey() {
  return randomBytes(64)
}

export function generateRsaKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKeyDer: privateKey.export({ type: "pkcs8", format: "der" }),
  }
}

export function uuidFromBytes(bytes) {
  const b = Buffer.from(bytes.subarray(0, 16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const hex = b.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function deviceIdentifierFromClientSecret(clientSecret) {
  const mac = createHmac("sha256", Buffer.from(clientSecret, "utf8"))
    .update("dsh-bots device identifier")
    .digest()
  return uuidFromBytes(mac)
}
