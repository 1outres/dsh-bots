import type { ConnectorText } from "@loutres/dsh-connectors/contract"

export const MIGRATION_STEP_KINDS = [
  "entry",
  "override",
  "client",
  "connection",
  "policy",
  "bot-entry",
  "delivery",
  "inbox",
  "action",
] as const

export type MigrationStepKind = (typeof MIGRATION_STEP_KINDS)[number]

export const MIGRATION_STEP_STATES = ["done", "skipped", "waiting"] as const

export type MigrationStepState = (typeof MIGRATION_STEP_STATES)[number]

export interface MigrationStepView {
  readonly key: string
  readonly kind: MigrationStepKind
  readonly state: MigrationStepState
  readonly entryId?: string
  readonly reason?: ConnectorText
  readonly at: number
}

export interface MigrationKindCounts {
  readonly done: number
  readonly skipped: number
  readonly waiting: number
  readonly pending: number
}

export type MigrationCounts = Readonly<Record<MigrationStepKind, MigrationKindCounts>>

export interface MigrationOAuth {
  readonly callbackPath: string
  readonly redirectUri: string
}

export interface BotMigrationView {
  readonly done: boolean
  readonly version: number
  readonly at?: number
  readonly steps: readonly MigrationStepView[]
  readonly counts: MigrationCounts
  readonly removals: number
  readonly heldMails: number
  readonly oauth: MigrationOAuth
}

export interface BotMigrationApi {
  status(origin: string): Promise<BotMigrationView>
  watch(origin: string, signal?: AbortSignal): AsyncIterable<BotMigrationView>
}

export function migrationKindOf(key: string): MigrationStepKind {
  const index = key.indexOf(":")
  const prefix = index < 0 ? key : key.slice(0, index)
  if ((MIGRATION_STEP_KINDS as readonly string[]).includes(prefix)) {
    return prefix as MigrationStepKind
  }
  throw new Error(`the migration step key "${key}" has no known kind`)
}

export function emptyMigrationCounts(): MigrationCounts {
  const zero = { done: 0, skipped: 0, waiting: 0, pending: 0 }
  return {
    entry: { ...zero },
    override: { ...zero },
    client: { ...zero },
    connection: { ...zero },
    policy: { ...zero },
    "bot-entry": { ...zero },
    delivery: { ...zero },
    inbox: { ...zero },
    action: { ...zero },
  }
}
