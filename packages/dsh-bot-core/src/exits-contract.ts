import type {
  BotRouteRecord,
  ExitAddRequest,
  ExitChange,
  ExitPhone,
  ExitPhonePath,
  ExitRecord,
  ExitStateView,
  ExitSupport,
  PhonePath,
} from "./shared/exits"

export interface BotExitRecords {
  exits(): ReadonlyMap<string, ExitRecord>
  route(botId: string): BotRouteRecord | undefined
  addExit(exitId: string, record: ExitRecord): Promise<void>
  changeExit(exitId: string, change: (current: ExitRecord) => ExitRecord): Promise<ExitRecord>
  removeExit(exitId: string): Promise<void>
  holdBot(botId: string, reason: string): Promise<void>
  subscribe(listener: (change: ExitChange) => void): () => void
}

export interface BotEnvironmentPhones {
  path(exitId: string, botId: string, phone: ExitPhone): ExitPhonePath
  check(exitId: string, botId: string, phone: ExitPhone, signal: AbortSignal): Promise<void>
  attach(exitId: string, botId: string, phone: ExitPhone, signal: AbortSignal): Promise<void>
  detach(phoneId: string): Promise<void>
}

export interface BotExitPhones {
  path(botId: string, phone: ExitPhone): PhonePath
  check(botId: string, phone: ExitPhone, signal: AbortSignal): Promise<void>
  attach(botId: string, phone: ExitPhone, signal: AbortSignal): Promise<void>
  attached(phoneId: string): boolean
  detach(phoneId: string): Promise<void>
  subscribe(listener: () => void): () => void
}

export interface BotEnvironmentExits {
  readonly phones: BotEnvironmentPhones
  support(): ExitSupport
  state(exitId: string): ExitStateView
  setupCommand(exitId: string): string | undefined
  add(request: ExitAddRequest): Promise<void>
  replaceKey(exitId: string, config: string): Promise<void>
  remove(exitId: string): Promise<void>
  clear(exitId: string): Promise<void>
  forgetAbandoned(exitId: string): Promise<void>
  retryKey(exitId: string): Promise<void>
  cancelKey(exitId: string): Promise<void>
  forgetRetired(exitId: string, publicKey: string): Promise<void>
  rebuildGateway(exitId: string): Promise<void>
  check(): Promise<void>
  heldExit(botId: string): Promise<string | null>
  subscribe(listener: () => void): () => void
}
