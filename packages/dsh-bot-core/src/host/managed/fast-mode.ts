import type { BotFastModeBackend } from "../../fast-mode-contract"
import { type BotModelChoice, type BotModelSelection, selectionOf } from "../../shared/models"
import { modelIdOf } from "../models/delegates"
import type { ObservedSession } from "./observed"

export type FastModeModel =
  | { readonly kind: "known"; readonly selection: BotModelSelection }
  | { readonly kind: "unknown"; readonly reason: string }

export type FastModeRefusal =
  | { readonly kind: "not-allowed" }
  | { readonly kind: "model-unknown"; readonly reason: string }
  | { readonly kind: "provider-missing"; readonly provider: string }
  | { readonly kind: "unsupported"; readonly provider: string; readonly model: string }
  | {
      readonly kind: "unchecked"
      readonly provider: string
      readonly model: string
      readonly reason: string
    }

export type FastModePlan =
  | {
      readonly kind: "ready"
      readonly provider: string
      readonly backend: BotFastModeBackend
      readonly selection: BotModelSelection
    }
  | { readonly kind: "refused"; readonly reason: FastModeRefusal }

export type FastModeChange =
  | { readonly kind: "changed"; readonly enabled: boolean }
  | { readonly kind: "unchanged"; readonly enabled: boolean }
  | { readonly kind: "refused"; readonly reason: FastModeRefusal }

export type FastModeState = "on" | "off"

export interface FastModeUnchecked {
  readonly id: string
  readonly provider: string
  readonly reason: string
}

export type FastModeListing =
  | { readonly allowed: false }
  | {
      readonly allowed: true
      readonly supported: readonly string[]
      readonly unchecked: readonly FastModeUnchecked[]
    }

export type FastModeForkCopy =
  | { readonly kind: "copied" }
  | { readonly kind: "off" }
  | { readonly kind: "off-reason"; readonly reason: string }

export interface FastModeDeps {
  allowed(botId: string): boolean
  defaultModel(): BotModelSelection
  backend(provider: string): BotFastModeBackend | undefined
  backends(): readonly BotFastModeBackend[]
}

export interface FastMode {
  choiceModel(choice: BotModelChoice): FastModeModel
  sessionModel(observed: ObservedSession): FastModeModel
  plan(botId: string, model: FastModeModel): Promise<FastModePlan>
  confirm(botId: string, plan: Extract<FastModePlan, { readonly kind: "ready" }>): FastModePlan
  apply(
    botId: string,
    sessionId: string,
    plan: Extract<FastModePlan, { readonly kind: "ready" }>,
  ): Promise<FastModeChange>
  enable(botId: string, sessionId: string, model: FastModeModel): Promise<FastModeChange>
  disable(sessionId: string): Promise<FastModeChange>
  state(sessionId: string, model: FastModeModel): FastModeState | undefined
  listing(botId: string, choices: readonly BotModelChoice[]): Promise<FastModeListing>
  copyForFork(
    botId: string,
    sourceSessionId: string,
    childSessionId: string,
    readSource: () => Promise<ObservedSession>,
  ): Promise<FastModeForkCopy>
}

type ReadyPlan = Extract<FastModePlan, { readonly kind: "ready" }>

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function fastModeRefusalText(reason: FastModeRefusal): string {
  switch (reason.kind) {
    case "not-allowed":
      return "your owner does not allow fast mode for this bot"
    case "model-unknown":
      return reason.reason
    case "provider-missing":
      return `the provider "${reason.provider}" has no fast mode backend`
    case "unsupported":
      return `${reason.provider}/${reason.model} has no fast mode`
    case "unchecked":
      return `fast mode could not be checked for ${reason.provider}/${reason.model}: ${reason.reason}`
  }
}

export function fastModeListingText(listing: FastModeListing): string {
  if (!listing.allowed) return "Fast mode: your owner does not allow it."
  const models =
    listing.supported.length === 0
      ? "Fast mode is allowed; none of your models has it."
      : `Fast mode is allowed; models with it: ${listing.supported.join(", ")}.`
  if (listing.unchecked.length === 0) return models
  const unchecked = listing.unchecked
    .map((item) => `${item.id} (${item.provider}): ${item.reason}`)
    .join("; ")
  return `${models} Could not check: ${unchecked}.`
}

export function createFastMode(deps: FastModeDeps): FastMode {
  const choiceModel = (choice: BotModelChoice): FastModeModel => ({
    kind: "known",
    selection:
      choice.kind === "profile-default" ? { ...deps.defaultModel() } : { ...selectionOf(choice) },
  })

  const sessionModel = (observed: ObservedSession): FastModeModel => {
    const selection = observed.modelSelection
    if (selection === undefined) {
      return { kind: "unknown", reason: "the session's model is not known" }
    }
    if (selection.next === null) {
      return { kind: "known", selection: { ...deps.defaultModel() } }
    }
    return { kind: "known", selection: { ...selection.next } }
  }

  const plan = async (botId: string, model: FastModeModel): Promise<FastModePlan> => {
    if (!deps.allowed(botId)) {
      return { kind: "refused", reason: { kind: "not-allowed" } }
    }
    if (model.kind === "unknown") {
      return { kind: "refused", reason: { kind: "model-unknown", reason: model.reason } }
    }
    const { selection } = model
    const backend = deps.backend(selection.provider)
    if (backend === undefined) {
      return { kind: "refused", reason: { kind: "provider-missing", provider: selection.provider } }
    }
    let supported: boolean
    try {
      supported = await backend.supports(selection.model)
    } catch (error) {
      return {
        kind: "refused",
        reason: {
          kind: "unchecked",
          provider: selection.provider,
          model: selection.model,
          reason: messageOf(error),
        },
      }
    }
    if (!supported) {
      return {
        kind: "refused",
        reason: {
          kind: "unsupported",
          provider: selection.provider,
          model: selection.model,
        },
      }
    }
    return { kind: "ready", provider: selection.provider, backend, selection }
  }

  const confirm = (botId: string, ready: ReadyPlan): FastModePlan => {
    if (!deps.allowed(botId)) {
      return { kind: "refused", reason: { kind: "not-allowed" } }
    }
    const backend = deps.backend(ready.provider)
    if (backend === undefined) {
      return { kind: "refused", reason: { kind: "provider-missing", provider: ready.provider } }
    }
    return { ...ready, backend }
  }

  const apply = async (
    botId: string,
    sessionId: string,
    ready: ReadyPlan,
  ): Promise<FastModeChange> => {
    const checked = confirm(botId, ready)
    if (checked.kind === "refused") return checked
    if (checked.backend.enabled(sessionId)) {
      return { kind: "unchanged", enabled: true }
    }
    await checked.backend.setEnabled(sessionId, true)
    return { kind: "changed", enabled: true }
  }

  const enable = async (
    botId: string,
    sessionId: string,
    model: FastModeModel,
  ): Promise<FastModeChange> => {
    const planned = await plan(botId, model)
    if (planned.kind === "refused") return planned
    return apply(botId, sessionId, planned)
  }

  const disable = async (sessionId: string): Promise<FastModeChange> => {
    const enabled = deps.backends().filter((backend) => backend.enabled(sessionId))
    if (enabled.length === 0) return { kind: "unchanged", enabled: false }
    for (const backend of enabled) await backend.setEnabled(sessionId, false)
    return { kind: "changed", enabled: false }
  }

  const state = (sessionId: string, model: FastModeModel): FastModeState | undefined => {
    if (model.kind === "unknown") return undefined
    const backend = deps.backend(model.selection.provider)
    if (backend === undefined) return undefined
    return backend.enabled(sessionId) ? "on" : "off"
  }

  const listing = async (
    botId: string,
    choices: readonly BotModelChoice[],
  ): Promise<FastModeListing> => {
    if (!deps.allowed(botId)) return { allowed: false }
    const seen = new Set<string>()
    const entries: { readonly id: string; readonly model: FastModeModel }[] = []
    for (const choice of choices) {
      const id = modelIdOf(choice)
      if (seen.has(id)) continue
      seen.add(id)
      entries.push({ id, model: choiceModel(choice) })
    }
    const results = await Promise.all(
      entries.map(async (entry): Promise<FastModeListingEntry> => {
        if (entry.model.kind === "unknown") return { kind: "skipped" }
        const { selection } = entry.model
        const backend = deps.backend(selection.provider)
        if (backend === undefined) return { kind: "skipped" }
        try {
          return (await backend.supports(selection.model))
            ? { kind: "supported", id: entry.id }
            : { kind: "skipped" }
        } catch (error) {
          return {
            kind: "unchecked",
            item: { id: entry.id, provider: selection.provider, reason: messageOf(error) },
          }
        }
      }),
    )
    return {
      allowed: true,
      supported: results.flatMap((result) => (result.kind === "supported" ? [result.id] : [])),
      unchecked: results.flatMap((result) => (result.kind === "unchecked" ? [result.item] : [])),
    }
  }

  const copyForFork = async (
    botId: string,
    sourceSessionId: string,
    childSessionId: string,
    readSource: () => Promise<ObservedSession>,
  ): Promise<FastModeForkCopy> => {
    let observed: ObservedSession
    try {
      observed = await readSource()
    } catch (error) {
      return { kind: "off-reason", reason: `fast mode could not be checked: ${messageOf(error)}` }
    }
    const model = sessionModel(observed)
    if (model.kind === "unknown") {
      if (!deps.backends().some((each) => each.enabled(sourceSessionId))) {
        return { kind: "off" }
      }
      return {
        kind: "off-reason",
        reason: fastModeRefusalText({ kind: "model-unknown", reason: model.reason }),
      }
    }
    if (state(sourceSessionId, model) !== "on") return { kind: "off" }
    try {
      const result = await enable(botId, childSessionId, model)
      if (result.kind === "refused") {
        return { kind: "off-reason", reason: fastModeRefusalText(result.reason) }
      }
      return { kind: "copied" }
    } catch (error) {
      return { kind: "off-reason", reason: messageOf(error) }
    }
  }

  return {
    choiceModel,
    sessionModel,
    plan,
    confirm,
    apply,
    enable,
    disable,
    state,
    listing,
    copyForFork,
  }
}

type FastModeListingEntry =
  | { readonly kind: "supported"; readonly id: string }
  | { readonly kind: "skipped" }
  | { readonly kind: "unchecked"; readonly item: FastModeUnchecked }
