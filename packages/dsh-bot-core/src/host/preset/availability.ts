import type { BotPresetState } from "../../shared/preset"
import type { EnvironmentStatus } from "../environment"
import type { PresetRegistration } from "./realize"

export type PresetAvailability =
  | { readonly kind: "ready" }
  | { readonly kind: "updating" }
  | { readonly kind: "unavailable"; readonly problem: string }

export interface PresetAvailabilityDeps {
  registration(botId: string): PresetRegistration | undefined
  state(botId: string): BotPresetState | undefined
  environment: {
    status(botId: string): EnvironmentStatus
    ensuring(botId: string): boolean
  }
}

export function presetAvailability(
  deps: PresetAvailabilityDeps,
  botId: string,
): PresetAvailability {
  if (deps.registration(botId) !== undefined) return { kind: "ready" }
  const state = deps.state(botId)
  if (state === undefined) return { kind: "ready" }
  if (state.legacyMain === true) return { kind: "ready" }
  const status = deps.environment.status(botId)
  if (!status.ready && status.pending === true && deps.environment.ensuring(botId)) {
    return { kind: "updating" }
  }
  if (!state.ready) return { kind: "unavailable", problem: state.problem }
  return {
    kind: "unavailable",
    problem: status.ready ? "the preset is not registered yet" : status.problem,
  }
}
