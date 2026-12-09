import { argon2, createHash, createHmac, pbkdf2 } from "node:crypto"

export type KdfConfig =
  | { readonly algorithm: "pbkdf2"; readonly iterations: number }
  | {
      readonly algorithm: "argon2id"
      readonly iterations: number
      readonly memoryMiB: number
      readonly parallelism: number
    }

const MASTER_KEY_BYTES = 32
const BLOCK_BYTES = 32
const KEY_BYTES = 64
const PBKDF2_ITERATIONS = { least: 5000, most: 2_000_000 }
const ARGON2_ITERATIONS = { least: 2, most: 10 }
const ARGON2_MEMORY_MIB = { least: 15, most: 1024 }
const ARGON2_PARALLELISM = { least: 1, most: 16 }

const outsideRange = () =>
  new Error("the key derivation settings are outside the range this provider allows")

function within(value: number, bounds: { least: number; most: number }): boolean {
  return Number.isInteger(value) && value >= bounds.least && value <= bounds.most
}

function numberField(values: Readonly<Record<string, unknown>>, key: string): number {
  const value = values[key]
  if (typeof value !== "number" || !Number.isFinite(value)) throw outsideRange()
  return value
}

export function kdfConfigOf(values: Readonly<Record<string, unknown>>): KdfConfig {
  const kind = values.Kdf
  if (kind === 0) {
    const iterations = numberField(values, "KdfIterations")
    if (!within(iterations, PBKDF2_ITERATIONS)) throw outsideRange()
    return { algorithm: "pbkdf2", iterations }
  }
  if (kind === 1) {
    const iterations = numberField(values, "KdfIterations")
    const memoryMiB = numberField(values, "KdfMemory")
    const parallelism = numberField(values, "KdfParallelism")
    if (
      !within(iterations, ARGON2_ITERATIONS) ||
      !within(memoryMiB, ARGON2_MEMORY_MIB) ||
      !within(parallelism, ARGON2_PARALLELISM)
    ) {
      throw outsideRange()
    }
    return { algorithm: "argon2id", iterations, memoryMiB, parallelism }
  }
  throw outsideRange()
}

function checkConfig(config: KdfConfig): void {
  if (config.algorithm === "pbkdf2") {
    if (!within(config.iterations, PBKDF2_ITERATIONS)) throw outsideRange()
    return
  }
  if (config.algorithm !== "argon2id") throw outsideRange()
  if (
    !within(config.iterations, ARGON2_ITERATIONS) ||
    !within(config.memoryMiB, ARGON2_MEMORY_MIB) ||
    !within(config.parallelism, ARGON2_PARALLELISM)
  ) {
    throw outsideRange()
  }
}

function normalizedEmail(email: string): Uint8Array {
  return new TextEncoder().encode(email.trim().toLowerCase())
}

function runPbkdf2(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    pbkdf2(password, salt, iterations, MASTER_KEY_BYTES, "sha256", (error, key) => {
      if (error !== null) {
        reject(error)
        return
      }
      const bytes = new Uint8Array(key.length)
      bytes.set(key)
      key.fill(0)
      resolve(bytes)
    })
  })
}

function runArgon2(
  password: Uint8Array,
  salt: Uint8Array,
  config: { iterations: number; memoryMiB: number; parallelism: number },
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      {
        message: password,
        nonce: salt,
        parallelism: config.parallelism,
        memory: config.memoryMiB * 1024,
        passes: config.iterations,
        tagLength: MASTER_KEY_BYTES,
      },
      (error, key) => {
        if (error !== null) {
          reject(error)
          return
        }
        resolve(new Uint8Array(key))
      },
    )
  })
}

export async function deriveMasterKey(
  config: KdfConfig,
  email: string,
  password: Uint8Array,
): Promise<Uint8Array> {
  checkConfig(config)
  const salt = normalizedEmail(email)
  if (config.algorithm === "pbkdf2") {
    try {
      return await runPbkdf2(password, salt, config.iterations)
    } finally {
      salt.fill(0)
    }
  }
  const digest = createHash("sha256").update(salt).digest()
  salt.fill(0)
  const hashedSalt = new Uint8Array(digest.length)
  hashedSalt.set(digest)
  digest.fill(0)
  try {
    return await runArgon2(password, hashedSalt, config)
  } finally {
    hashedSalt.fill(0)
  }
}

export function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Uint8Array {
  if (!Number.isInteger(length) || length <= 0 || length > 255 * BLOCK_BYTES) {
    throw new Error("the expanded key length is out of range")
  }
  const blocks = Math.ceil(length / BLOCK_BYTES)
  const all = new Uint8Array(blocks * BLOCK_BYTES)
  let previous = new Uint8Array(0)
  for (let index = 1; index <= blocks; index++) {
    const hmac = createHmac("sha256", prk)
    hmac.update(previous)
    hmac.update(info)
    hmac.update(Uint8Array.of(index))
    const block = hmac.digest()
    all.set(block, (index - 1) * BLOCK_BYTES)
    previous.fill(0)
    previous = new Uint8Array(block.length)
    previous.set(block)
    block.fill(0)
  }
  previous.fill(0)
  const key = all.slice(0, length)
  all.fill(0)
  return key
}

export function stretchMasterKey(masterKey: Uint8Array): Uint8Array {
  if (masterKey.length !== MASTER_KEY_BYTES) throw new Error("a master key is 32 bytes")
  const encoder = new TextEncoder()
  const enc = hkdfExpand(masterKey, encoder.encode("enc"), BLOCK_BYTES)
  const mac = hkdfExpand(masterKey, encoder.encode("mac"), BLOCK_BYTES)
  const stretched = new Uint8Array(KEY_BYTES)
  stretched.set(enc)
  stretched.set(mac, BLOCK_BYTES)
  enc.fill(0)
  mac.fill(0)
  return stretched
}
