import type { ExitRecord } from "@loutres/dsh-bot-core"

export type ExitState = { readonly attempt: number } & (
  | { readonly kind: "absent" }
  | { readonly kind: "starting" }
  | { readonly kind: "locked" }
  | {
      readonly kind: "up"
      readonly address: string
      readonly relay: string
      readonly at: number
    }
  | { readonly kind: "down"; readonly reason: string }
  | { readonly kind: "quarantined"; readonly reason: string }
)

type Observation =
  | { readonly type: "found-locked" }
  | {
      readonly type: "passed"
      readonly address: string
      readonly relay: string
      readonly at: number
    }
  | { readonly type: "outage"; readonly reason: string }

export type ExitEvent =
  | { readonly type: "start" }
  | { readonly type: "lock" }
  | ({ readonly attempt: number } & Observation)
  | { readonly type: "leak"; readonly reason: string }
  | { readonly type: "gone" }
  | { readonly type: "cleared" }

export const usable = (state: ExitState) => state.kind === "up"

export const initialExit = ({ quarantine }: Pick<ExitRecord, "quarantine">): ExitState =>
  quarantine === null
    ? { kind: "absent", attempt: 0 }
    : { kind: "quarantined", attempt: 0, reason: quarantine.reason }

export function reduceExit(state: ExitState, event: ExitEvent): ExitState {
  const next = state.attempt + 1
  if (state.kind === "quarantined") {
    return event.type === "cleared" ? { kind: "absent", attempt: next } : state
  }
  switch (event.type) {
    case "start":
      return { kind: "starting", attempt: next }
    case "lock":
      return { kind: "locked", attempt: next }
    case "leak":
      return { kind: "quarantined", attempt: next, reason: event.reason }
    case "gone":
      return { kind: "absent", attempt: next }
    case "cleared":
      return state
    case "found-locked":
    case "passed":
    case "outage":
      return state.kind === "absent" || event.attempt !== state.attempt
        ? state
        : observed(state.attempt, event)
  }
}

function observed(attempt: number, seen: Observation): ExitState {
  switch (seen.type) {
    case "found-locked":
      return { kind: "locked", attempt }
    case "outage":
      return { kind: "down", attempt, reason: seen.reason }
    case "passed": {
      const { address, relay, at } = seen
      return { kind: "up", attempt, address, relay, at }
    }
  }
}
