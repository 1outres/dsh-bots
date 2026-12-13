const HEX = "0123456789abcdef"

export function uuidFromBytes(bytes: Uint8Array): string {
  const value = bytes.slice(0, 16)
  value[6] = ((value[6] as number) & 0x0f) | 0x40
  value[8] = ((value[8] as number) & 0x3f) | 0x80
  let text = ""
  try {
    for (let index = 0; index < 16; index++) {
      if (index === 4 || index === 6 || index === 8 || index === 10) text += "-"
      const byte = value[index] as number
      text += HEX[byte >> 4]
      text += HEX[byte & 15]
    }
    return text
  } finally {
    value.fill(0)
  }
}
