const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const BASE64URL = /^[A-Za-z0-9_-]*={0,2}$/

export function decodeBase64(text: string): Uint8Array {
  if (!BASE64.test(text)) throw new Error("a value is not base64")
  return copyOut(Buffer.from(text, "base64"))
}

export function decodeBase64Url(text: string): Uint8Array {
  const bare = text.replace(/=+$/, "")
  if (!BASE64URL.test(bare)) throw new Error("a value is not base64url")
  const base64 = bare
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(bare.length / 4) * 4, "=")
  return decodeBase64(base64)
}

export function copyOut(buffer: Buffer): Uint8Array {
  const bytes = new Uint8Array(buffer.length)
  bytes.set(buffer)
  buffer.fill(0)
  return bytes
}
