import { decodeBase64, decodeBase64Url } from "../crypto/base64"

const decoder = new TextDecoder("utf-8", { fatal: true })
const broken = () => new Error("the server sent text this provider cannot read")

export function metadataText(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes)
  } catch {
    throw broken()
  } finally {
    bytes.fill(0)
  }
}

export function metadataBase64(bytes: Uint8Array): Uint8Array {
  return decodeBase64(metadataText(bytes))
}

export function metadataBase64Url(bytes: Uint8Array): Uint8Array {
  return decodeBase64Url(metadataText(bytes))
}

export function base64UrlFromText(text: string): Uint8Array {
  return decodeBase64Url(text)
}

export function guidFromText(text: string): Uint8Array {
  const hex = text.replaceAll("-", "")
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw broken()
  const output = new Uint8Array(16)
  for (let index = 0; index < 16; index++) {
    output[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return output
}
