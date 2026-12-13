import { HelperProtocolError, isRecord, oneKey } from "../helper/protocol"
import type { KeyEvent } from "./events"

export type KeysFailure =
  | "devtools"
  | "not-found"
  | "ambiguous"
  | "opaque-origin"
  | "protocol"
  | "failed"

export type KeysReply =
  | { readonly kind: "located"; readonly origin: string }
  | { readonly kind: "done"; readonly count: number }
  | { readonly kind: "error"; readonly code: KeysFailure }

export interface KeysRequest {
  readonly devtools: string
  readonly mark: string
}

export interface KeysPress {
  readonly press: { readonly events: readonly KeyEvent[] }
}

export interface KeysFinish {
  readonly finish: true
}

const FAILURES: readonly KeysFailure[] = [
  "devtools",
  "not-found",
  "ambiguous",
  "opaque-origin",
  "protocol",
  "failed",
]
const ORIGIN = /^https?:\/\/[^/\s]{1,260}$/

export function parseKeysReply(value: unknown): KeysReply {
  if (!isRecord(value)) throw new HelperProtocolError("a line that is not an object")
  const key = oneKey(value)
  const body = value[key]
  switch (key) {
    case "located": {
      if (!isRecord(body) || typeof body.origin !== "string" || !ORIGIN.test(body.origin)) {
        throw new HelperProtocolError("a location without a web origin")
      }
      return { kind: "located", origin: body.origin }
    }
    case "done": {
      if (
        !isRecord(body) ||
        typeof body.count !== "number" ||
        !Number.isSafeInteger(body.count) ||
        body.count < 0
      ) {
        throw new HelperProtocolError("a malformed count")
      }
      return { kind: "done", count: body.count }
    }
    case "error": {
      if (!(FAILURES as readonly unknown[]).includes(body)) {
        throw new HelperProtocolError("an unknown failure")
      }
      return { kind: "error", code: body as KeysFailure }
    }
    default:
      throw new HelperProtocolError("an unknown line")
  }
}
