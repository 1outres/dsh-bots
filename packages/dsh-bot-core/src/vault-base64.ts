const BASE64 = new TextEncoder().encode(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
)
const BASE64URL = new TextEncoder().encode(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
)
const PAD = 0x3d

function encode(bytes: Uint8Array, alphabet: Uint8Array, pad: boolean): Uint8Array {
  const whole = Math.floor(bytes.length / 3)
  const rest = bytes.length - whole * 3
  const length = whole * 4 + (rest === 0 ? 0 : pad ? 4 : rest + 1)
  const out = new Uint8Array(length)
  let at = 0
  for (let i = 0; i < whole * 3; i += 3) {
    const n =
      ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8) | (bytes[i + 2] as number)
    out[at++] = alphabet[(n >> 18) & 63] as number
    out[at++] = alphabet[(n >> 12) & 63] as number
    out[at++] = alphabet[(n >> 6) & 63] as number
    out[at++] = alphabet[n & 63] as number
  }
  if (rest > 0) {
    const a = bytes[whole * 3] as number
    const b = rest === 2 ? (bytes[whole * 3 + 1] as number) : 0
    const n = (a << 16) | (b << 8)
    out[at++] = alphabet[(n >> 18) & 63] as number
    out[at++] = alphabet[(n >> 12) & 63] as number
    if (rest === 2) out[at++] = alphabet[(n >> 6) & 63] as number
    else if (pad) out[at++] = PAD
    if (pad) out[at++] = PAD
  }
  return out
}

export function base64Bytes(bytes: Uint8Array): Uint8Array {
  return encode(bytes, BASE64, true)
}

export function base64UrlBytes(bytes: Uint8Array): Uint8Array {
  return encode(bytes, BASE64URL, false)
}
