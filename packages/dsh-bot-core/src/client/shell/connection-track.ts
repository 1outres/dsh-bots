import type { ConnectionNotice } from "./shell-view"

export const RESTORED_SHOWN_MS = 3000

export type ConnectionTrack =
  | { readonly kind: "steady" }
  | { readonly kind: "lost"; readonly notice: ConnectionNotice; readonly since: number }
  | { readonly kind: "restored"; readonly at: number }

export const STEADY: ConnectionTrack = { kind: "steady" }

export function trackConnection(
  previous: ConnectionTrack,
  notice: ConnectionNotice | undefined,
  now: number,
): ConnectionTrack {
  if (notice !== undefined) {
    if (previous.kind === "lost" && previous.notice === notice) return previous
    return { kind: "lost", notice, since: previous.kind === "lost" ? previous.since : now }
  }
  switch (previous.kind) {
    case "steady":
      return previous
    case "lost":
      return { kind: "restored", at: now }
    case "restored":
      return now - previous.at >= RESTORED_SHOWN_MS ? STEADY : previous
  }
}

export function lostFor(track: Extract<ConnectionTrack, { kind: "lost" }>, now: number): number {
  return Math.max(0, now - track.since)
}
