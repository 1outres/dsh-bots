const PADDING = 0x3d

function isSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d
}

function base32Value(byte: number): number {
  if (byte >= 0x41 && byte <= 0x5a) return byte - 0x41
  if (byte >= 0x61 && byte <= 0x7a) return byte - 0x61
  if (byte >= 0x32 && byte <= 0x37) return byte - 0x32 + 26
  return -1
}

export function decodeBase32(bytes: Uint8Array): Uint8Array {
  const values: number[] = []
  let padded = false
  for (const byte of bytes) {
    if (isSpace(byte)) continue
    if (byte === PADDING) {
      padded = true
      continue
    }
    if (padded) throw new Error("the base32 seed has characters after its padding")
    const value = base32Value(byte)
    if (value < 0) throw new Error("the base32 seed has a character it cannot read")
    values.push(value)
  }
  if (values.length < 2) throw new Error("the base32 seed is empty")
  const output: number[] = []
  let buffer = 0
  let bits = 0
  for (const value of values) {
    buffer = (buffer << 5) | value
    bits += 5
    if (bits >= 8) {
      bits -= 8
      output.push((buffer >>> bits) & 0xff)
    }
  }
  if (output.length === 0) throw new Error("the base32 seed is too short")
  return Uint8Array.from(output)
}
