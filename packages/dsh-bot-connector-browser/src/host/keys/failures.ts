import type { KeysFailure } from "./protocol"

const TEXTS: Readonly<Record<KeysFailure, string>> = {
  devtools:
    "the browser's DevTools could not be reached; check that the browser is ready and try again",
  "not-found": "the marked tab is gone (the page changed); try again",
  ambiguous: "the marked tab could not be told apart from another; try again",
  "opaque-origin":
    "the tab has no web origin (it may be blank or sandboxed); open a page and try again",
  protocol: "the browser's keys helper did not accept the request",
  failed: "the browser's keys helper failed",
}

export class KeysFailureError extends Error {
  constructor(readonly code: KeysFailure) {
    super(TEXTS[code])
    this.name = "KeysFailureError"
  }
}
