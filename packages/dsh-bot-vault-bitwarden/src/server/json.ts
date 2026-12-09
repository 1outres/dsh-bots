import { ServerFailure } from "./failure"

const decoder = new TextDecoder("utf-8", { fatal: true })

export function decodeJson(body: Uint8Array): unknown {
  let text: string
  try {
    text = decoder.decode(body)
  } catch {
    throw new ServerFailure("invalid-response")
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new ServerFailure("invalid-response")
  }
}
