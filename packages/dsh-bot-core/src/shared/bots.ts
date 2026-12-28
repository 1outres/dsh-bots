import type { BotAvatar } from "./avatar"
import type { BotEnvironmentCapacityState, BotEnvironmentNeed } from "./environment"
import type { BotModelCatalog, BotModelsChange, BotModelsView } from "./models"
import type { BotToolExecution } from "./tool-execution"

export const BOT_CREATION_OPTIONS = ["workstation"] as const

export type BotCreationOption = (typeof BOT_CREATION_OPTIONS)[number]

export function isBotCreationOption(value: unknown): value is BotCreationOption {
  return (BOT_CREATION_OPTIONS as readonly unknown[]).includes(value)
}

export const BOT_DELIVERY_MODES = ["steer", "queue"] as const

export type BotDeliveryMode = (typeof BOT_DELIVERY_MODES)[number]

export const NEW_BOT_BUSY_DELIVERY: BotDeliveryMode = "steer"

export interface BotView {
  readonly id: string
  readonly name: string
  readonly avatar: BotAvatar
  readonly mainSessionId: string
  readonly mainStartedAt: number
  readonly sessionIds: readonly string[]
  readonly formerMainIds: readonly string[]
  readonly timezone: string
  readonly language?: string
  readonly busyDelivery: BotDeliveryMode
  readonly toolExecution: BotToolExecution
  readonly createdAt: number
}

export function sessionsOfBot(bot: BotView): readonly string[] {
  return [bot.mainSessionId, ...bot.sessionIds]
}

const PROVISION_PHASES = ["queued", "image", "creating", "booting", "connecting"] as const

export const ENVIRONMENT_PHASES = [...PROVISION_PHASES, "updating"] as const

export type EnvironmentPhase = (typeof ENVIRONMENT_PHASES)[number]

export const CREATION_PHASES = [...PROVISION_PHASES, "preset", "starting-main"] as const

export type CreationPhase = (typeof CREATION_PHASES)[number]

export interface BotFailure {
  readonly message: string
  readonly at: number
}

export type BotOperation =
  | { readonly kind: "create"; readonly phase: CreationPhase }
  | { readonly kind: "remove" }

export interface PendingBotView {
  readonly id: string
  readonly name: string
  readonly avatar: BotAvatar
  readonly operation: BotOperation
  readonly startedAt: number
  readonly failure?: BotFailure
  readonly sessionIds: readonly string[]
  readonly createdAt: number
}

export interface BotsSnapshot {
  readonly bots: readonly BotView[]
  readonly pending: readonly PendingBotView[]
  readonly preparingSessionIds: readonly string[]
}

export function botSessionIds(snapshot: BotsSnapshot): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const pending of snapshot.pending) {
    for (const id of pending.sessionIds) ids.add(id)
  }
  for (const bot of snapshot.bots) {
    for (const id of sessionsOfBot(bot)) ids.add(id)
  }
  return ids
}

export interface BotAccepted {
  readonly accepted: true
}

export type BotCreationChoices = { readonly [Option in BotCreationOption]: boolean }

export interface BotCreateInput extends BotCreationChoices {
  readonly name: string
  readonly avatar: BotAvatar
  readonly language: string
  readonly timezone: string
  readonly models?: BotModelsChange
  readonly channels: readonly string[]
}

export interface BotCreationOptionOffer {
  readonly option: BotCreationOption
  readonly needs: readonly BotEnvironmentNeed[]
}

export interface BotCreationOffer {
  readonly options: readonly BotCreationOptionOffer[]
  readonly capacity: BotEnvironmentCapacityState
}

export interface BotUpdateInput {
  readonly name?: string
  readonly avatar?: BotAvatar
  readonly timezone?: string
  readonly language?: string
  readonly busyDelivery?: BotDeliveryMode
}

export interface BotsApi {
  watch(signal?: AbortSignal): AsyncIterable<BotsSnapshot>
  create(input: BotCreateInput): Promise<{ readonly id: string }>
  creationOptions(): Promise<BotCreationOffer>
  retryCreate(id: string): Promise<BotAccepted>
  discardCreate(id: string): Promise<BotAccepted>
  update(id: string, input: BotUpdateInput): Promise<BotView>
  removeBot(id: string): Promise<BotAccepted>
  retryRemove(id: string): Promise<BotAccepted>
  dismissRemove(id: string): Promise<BotAccepted>
  createSession(botId: string): Promise<{ readonly sessionId: string }>
  models(id: string): Promise<BotModelsView>
  watchModels(id: string, signal?: AbortSignal): AsyncIterable<BotModelsView>
  configureModels(id: string, change: BotModelsChange): Promise<BotModelsView>
  setFastModeAllowed(id: string, allowed: boolean): Promise<BotModelsView>
  modelCatalog(): Promise<BotModelCatalog>
  setToolExecution(id: string, toolExecution: BotToolExecution): Promise<BotView>
}

export const TOOL_EXECUTION_ERROR_CODES = [
  "bot-tool-execution/not-found",
  "bot-tool-execution/refused",
] as const

export type ToolExecutionErrorCode = (typeof TOOL_EXECUTION_ERROR_CODES)[number]

export type ToolExecutionErrorDetails = {
  readonly [Code in ToolExecutionErrorCode]: Readonly<Record<string, never>>
}

export const MAX_NAME_LENGTH = 64
export function validateName(name: unknown): string {
  if (typeof name !== "string") throw new Error("name must be a string")
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new Error("name is empty")
  if (trimmed.length > MAX_NAME_LENGTH) throw new Error(`name is longer than ${MAX_NAME_LENGTH}`)
  return trimmed
}

export function validateCreationChoices(input: unknown): BotCreationChoices {
  if (typeof input !== "object" || input === null) throw new Error("the creation is missing")
  const value = input as Record<string, unknown>
  return Object.fromEntries(
    BOT_CREATION_OPTIONS.map((option) => {
      const chosen = value[option]
      if (typeof chosen !== "boolean") throw new Error(`${option} must be true or false`)
      return [option, chosen]
    }),
  ) as BotCreationChoices
}

export function validateBusyDelivery(mode: unknown): BotDeliveryMode {
  const known = BOT_DELIVERY_MODES.find((candidate) => candidate === mode)
  if (known === undefined) {
    throw new Error(`busyDelivery must be one of ${BOT_DELIVERY_MODES.join(", ")}`)
  }
  return known
}

const LANGUAGE_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/

export function validateLanguage(language: unknown): string {
  if (typeof language !== "string" || !LANGUAGE_TAG.test(language)) {
    throw new Error("language must be a BCP 47 language tag such as en or ja")
  }
  return language
}
