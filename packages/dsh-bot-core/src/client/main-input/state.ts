import type { MainInputState } from "../../shared/main-input"
import { EMPTY_DRAFT, type MainDraft, type Sendable, sendableOf } from "./draft"

export type ComposerConnection =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly state: MainInputState }
  | { readonly status: "reconnecting"; readonly state: MainInputState }
  | { readonly status: "failed"; readonly message: string }

export type SendCheck =
  | { readonly kind: "confirming"; readonly requestId: string }
  | { readonly kind: "unconfirmed"; readonly requestId: string }

export interface ComposerState {
  readonly connection: ComposerConnection
  readonly draft: MainDraft
  readonly sending: boolean
  readonly stopping: boolean
  readonly sendCheck?: SendCheck
  readonly stopCheck?: "confirming"
  readonly notice?: string
}

export const INITIAL_COMPOSER: ComposerState = {
  connection: { status: "loading" },
  draft: EMPTY_DRAFT,
  sending: false,
  stopping: false,
}

export const stateReceived = (composer: ComposerState, state: MainInputState): ComposerState => ({
  ...composer,
  connection: { status: "ready", state },
})

export function connectionLost(
  composer: ComposerState,
  message: string | undefined,
): ComposerState {
  const { connection } = composer
  return {
    ...composer,
    connection:
      connection.status === "ready" || connection.status === "reconnecting"
        ? { status: "reconnecting", state: connection.state }
        : { status: "failed", message: message ?? "The connection was lost." },
  }
}

export const inputStateOf = (composer: ComposerState): MainInputState | undefined =>
  composer.connection.status === "ready" || composer.connection.status === "reconnecting"
    ? composer.connection.state
    : undefined

export const noticed = (composer: ComposerState, notice: string): ComposerState => ({
  ...composer,
  notice,
})

export const sendStarted = (composer: ComposerState): ComposerState => {
  const { sendCheck: _check, ...rest } = composer
  return withoutNotice({ ...rest, sending: true })
}

export const sendChecking = (composer: ComposerState, requestId: string): ComposerState => ({
  ...composer,
  sending: false,
  sendCheck: { kind: "confirming", requestId },
})

export const sendUnconfirmed = (composer: ComposerState, requestId: string): ComposerState =>
  composer.sendCheck?.requestId === requestId
    ? { ...composer, sendCheck: { kind: "unconfirmed", requestId } }
    : composer

export const sendChecked = (composer: ComposerState): ComposerState => {
  const { sendCheck: _check, ...rest } = composer
  return { ...rest, sending: false }
}

export const stopStarted = (composer: ComposerState): ComposerState => {
  const { stopCheck: _check, ...rest } = composer
  return withoutNotice({ ...rest, stopping: true })
}

export const stopChecking = (composer: ComposerState): ComposerState => ({
  ...composer,
  stopping: false,
  stopCheck: "confirming",
})

export const stopSettled = (composer: ComposerState): ComposerState => {
  const { stopCheck: _check, ...rest } = composer
  return { ...rest, stopping: false }
}

export function withoutNotice(composer: ComposerState): ComposerState {
  if (composer.notice === undefined) return composer
  const { notice: _, ...rest } = composer
  return rest
}

export type ComposerAvailability =
  | { readonly kind: "ready"; readonly state: MainInputState }
  | { readonly kind: "unavailable"; readonly reason: "connecting" | "no-main" | "failed" }

export function availabilityOf(composer: ComposerState): ComposerAvailability {
  const { connection } = composer
  switch (connection.status) {
    case "loading":
    case "reconnecting":
      return { kind: "unavailable", reason: "connecting" }
    case "failed":
      return { kind: "unavailable", reason: "failed" }
    case "ready":
      return connection.state.mainSessionId === undefined
        ? { kind: "unavailable", reason: "no-main" }
        : { kind: "ready", state: connection.state }
  }
}

export type SendReadiness =
  | "ready"
  | "empty"
  | "locked"
  | "uploading"
  | "failed"
  | "connecting"
  | "unavailable"

export type PrimaryAction =
  | { readonly kind: "send"; readonly readiness: SendReadiness }
  | { readonly kind: "stop"; readonly enabled: boolean }
  | { readonly kind: "sending" }

export const sendDisabled = (readiness: SendReadiness): boolean =>
  readiness === "empty" ||
  readiness === "locked" ||
  readiness === "connecting" ||
  readiness === "unavailable"

export interface StopAction {
  readonly enabled: boolean
}

export interface ComposerActions {
  readonly primary: PrimaryAction
  readonly stop?: StopAction
}

function readinessOf(locked: boolean, sendable: Sendable): SendReadiness {
  if (locked) return "locked"
  if (sendable.ok) return "ready"
  return sendable.reason
}

export function actionsOf(composer: ComposerState, locked: boolean): ComposerActions {
  const availability = availabilityOf(composer)
  const running = availability.kind === "ready" && availability.state.activity === "running"
  const stop: StopAction = { enabled: !composer.stopping }
  if (composer.sending)
    return running ? { primary: { kind: "sending" }, stop } : { primary: { kind: "sending" } }
  const sendable = sendableOf(composer.draft)
  if (running && sendable.ok === false && sendable.reason === "empty") {
    return { primary: { kind: "stop", enabled: stop.enabled } }
  }
  const readiness =
    locked || availability.kind === "ready"
      ? readinessOf(locked, sendable)
      : availability.reason === "connecting"
        ? "connecting"
        : "unavailable"
  const primary: PrimaryAction = { kind: "send", readiness }
  return running ? { primary, stop } : { primary }
}
