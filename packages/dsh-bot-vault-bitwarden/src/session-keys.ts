export class SessionKeys {
  #masterKey: Uint8Array | undefined
  #clientSecret: Uint8Array | undefined
  #wiped = false

  constructor(clientSecret: Uint8Array) {
    this.#clientSecret = clientSecret
  }

  get clientSecret(): Uint8Array {
    if (this.#clientSecret === undefined) throw new Error("the session keys are gone")
    return this.#clientSecret
  }

  get masterKey(): Uint8Array {
    if (this.#masterKey === undefined) throw new Error("the session is not open")
    return this.#masterKey
  }

  adoptMasterKey(bytes: Uint8Array): void {
    if (this.#wiped) {
      bytes.fill(0)
      throw new Error("the session keys are gone")
    }
    if (this.#masterKey !== undefined) throw new Error("the session already has a master key")
    if (bytes.length !== 32) {
      bytes.fill(0)
      throw new Error("a master key is 32 bytes")
    }
    this.#masterKey = bytes
  }

  wipe(): void {
    this.#wiped = true
    this.#masterKey?.fill(0)
    this.#masterKey = undefined
    this.#clientSecret?.fill(0)
    this.#clientSecret = undefined
  }
}
