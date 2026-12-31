import { screenNotice } from "./screen-notice"
import type { ScreenState } from "./screen-session"

export interface Abilities {
  readonly take: "take" | "take.other" | null
  readonly release: "release" | "release.stopping" | null
  readonly start: boolean
  readonly touch: boolean
  readonly keys: boolean
  readonly type: boolean
}

const NONE: Abilities = {
  take: null,
  release: null,
  start: false,
  touch: false,
  keys: false,
  type: false,
}

export const holdsControl = ({ holder }: Pick<ScreenState, "holder">): boolean =>
  holder === "self" || holder === "stopping" || holder === "returning"

export function abilitiesOf(state: ScreenState, now: number): Abilities {
  const { status, holder, frame, absent, sending } = state
  if (status !== "connected") return NONE
  const seen = frame !== null
  switch (holder) {
    case "agent":
      return { ...NONE, take: seen ? "take" : null, start: absent?.state === "stopped" }
    case "other":
      return { ...NONE, take: seen ? "take.other" : null }
    case "stopping":
      return { ...NONE, release: "release.stopping" }
    case "returning":
      return NONE
    case "self": {
      const free = seen && sending === null
      return {
        ...NONE,
        release: "release",
        start: absent?.state === "stopped",
        touch: free && screenNotice(state, now).key === "live",
        keys: free,
        type: free,
      }
    }
  }
}
