const PAD = 0x3d
const INVALID = 0xff

const ALPHABET = new TextEncoder().encode(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
)

const VALUES = (() => {
  const table = new Uint8Array(256).fill(INVALID)
  ALPHABET.forEach((code, value) => {
    table[code] = value
  })
  return table
})()

const notBase64Url = () => new Error("a value is not base64url")

function unpaddedLength(input: Uint8Array): number {
  let end = input.length
  while (end > 0 && input[end - 1] === PAD) end--
  const padding = input.length - end
  if (padding > 2 || (padding > 0 && input.length % 4 !== 0)) throw notBase64Url()
  if (end % 4 === 1) throw notBase64Url()
  return end
}

export function decodeBase64UrlBytes(input: Uint8Array): Uint8Array {
  const end = unpaddedLength(input)
  const output = new Uint8Array(Math.floor((end * 3) / 4))
  let buffer = 0
  let bits = 0
  let written = 0
  try {
    for (let index = 0; index < end; index++) {
      const value = VALUES[input[index] as number] as number
      if (value === INVALID) throw notBase64Url()
      buffer = ((buffer << 6) | value) & 0xfff
      bits += 6
      if (bits >= 8) {
        bits -= 8
        output[written++] = (buffer >> bits) & 0xff
      }
    }
    if ((buffer & ((1 << bits) - 1)) !== 0) throw notBase64Url()
    return output
  } catch (error) {
    output.fill(0)
    throw error
  } finally {
    buffer = 0
  }
}
