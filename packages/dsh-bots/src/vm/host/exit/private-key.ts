const KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/
const HIDDEN = "[private key]"

export const isWireguardKey = (text: string) => KEY.test(text)

export class PrivateKey {
  readonly #text: string

  private constructor(text: string) {
    this.#text = text
  }

  static parse(text: string): PrivateKey | undefined {
    return isWireguardKey(text) ? new PrivateKey(text) : undefined
  }

  use<T>(work: (text: string) => T): T {
    return work(this.#text)
  }

  toString(): string {
    return HIDDEN
  }

  toJSON(): string {
    return HIDDEN
  }
}
