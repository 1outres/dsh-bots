import type {
  BotRouteRecord,
  ExitAddRequest,
  ExitChange,
  ExitRecord,
  ExitStateView,
  ExitSupport,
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

export interface BotEnvironmentExits {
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
