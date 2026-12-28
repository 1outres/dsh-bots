import {
  BOT_MODEL_ROLE_IDS,
  type BotModelChoice,
  type BotModelSettings,
  type BotModelsChange,
  DEFAULT_BOT_MODELS,
  sameModelChoice,
} from "../../shared/models"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { BotModelsRecord } from "./domain"

export interface BotModelStoreDeps {
  readonly queue: WriteQueue
  readonly models: BotTable<BotModelsRecord>
  now(): number
}

export interface StoredBotModels {
  readonly models: BotModelSettings
  readonly mainPending: boolean
  readonly fastModeAllowed: boolean
}

export interface BotModelStore {
  migrate(botIds: Iterable<string>): Promise<void>
  get(botId: string): StoredBotModels
  has(botId: string): boolean
  create(botId: string, settings: BotModelSettings): Promise<void>
  configure(botId: string, change: BotModelsChange): Promise<StoredBotModels>
  markApplied(botId: string, applied: BotModelChoice): Promise<void>
  setFastModeAllowed(botId: string, allowed: boolean): Promise<StoredBotModels>
  discard(botId: string): Promise<void>
  purge(exists: (botId: string) => boolean): Promise<void>
  subscribe(listener: (botId: string) => void): () => void
}

function withDefaults(roles: BotModelsRecord["roles"]): BotModelSettings {
  return {
    main: roles.main ?? DEFAULT_BOT_MODELS.main,
    utility: roles.utility ?? DEFAULT_BOT_MODELS.utility,
    delegates: roles.delegates ?? DEFAULT_BOT_MODELS.delegates,
  }
}

const missingRoles = (roles: BotModelsRecord["roles"]) =>
  BOT_MODEL_ROLE_IDS.filter((role) => roles[role] === undefined)

function settingsOf(botId: string, roles: BotModelsRecord["roles"]): BotModelSettings {
  const { main, utility, delegates } = roles
  if (main === undefined || utility === undefined || delegates === undefined) {
    throw new Error(
      `the model settings of bot "${botId}" lack ${missingRoles(roles).join(", ")}; they are completed at start-up`,
    )
  }
  return { main, utility, delegates }
}

function fastModeAllowedOf(botId: string, record: BotModelsRecord): boolean {
  if (record.fastModeAllowed === undefined) {
    throw new Error(
      `the model settings of bot "${botId}" lack fastModeAllowed; it is completed at start-up`,
    )
  }
  return record.fastModeAllowed
}

function rolesOf(settings: BotModelSettings): BotModelsRecord["roles"] {
  return { main: settings.main, utility: settings.utility, delegates: [...settings.delegates] }
}

export function createBotModelStore(deps: BotModelStoreDeps): BotModelStore {
  const { models } = deps
  const listeners = new Set<(botId: string) => void>()
  const publish = (botId: string) => {
    for (const listener of [...listeners]) listener(botId)
  }
  const require = (botId: string): BotModelsRecord => {
    const record = models.get(botId)
    if (record === undefined) throw new Error(`bot "${botId}" has no model settings`)
    return record
  }
  const view = (botId: string, record: BotModelsRecord): StoredBotModels => ({
    models: settingsOf(botId, record.roles),
    mainPending: record.mainPending === true,
    fastModeAllowed: fastModeAllowedOf(botId, record),
  })
  const write = async (botId: string, record: BotModelsRecord) => {
    await models.put(botId, record)
    publish(botId)
  }

  return {
    migrate: (botIds) =>
      deps.queue.run(async () => {
        for (const botId of botIds) {
          const record = models.get(botId)
          if (record === undefined) {
            await write(botId, {
              roles: rolesOf(DEFAULT_BOT_MODELS),
              fastModeAllowed: false,
              updatedAt: deps.now(),
            })
          } else if (
            missingRoles(record.roles).length > 0 ||
            record.fastModeAllowed === undefined
          ) {
            await write(botId, {
              ...record,
              roles: rolesOf(withDefaults(record.roles)),
              fastModeAllowed: record.fastModeAllowed ?? false,
            })
          }
        }
      }),
    get: (botId) => view(botId, require(botId)),
    has: (botId) => models.get(botId) !== undefined,
    create: (botId, settings) =>
      deps.queue.run(async () => {
        if (models.get(botId) !== undefined) {
          throw new Error(`bot "${botId}" already has model settings`)
        }
        await write(botId, {
          roles: rolesOf(settings),
          fastModeAllowed: false,
          updatedAt: deps.now(),
        })
      }),
    configure: (botId, change) =>
      deps.queue.run(async () => {
        const current = require(botId)
        const fastModeAllowed = fastModeAllowedOf(botId, current)
        const next: BotModelsRecord = {
          roles: rolesOf({ ...settingsOf(botId, current.roles), ...change }),
          fastModeAllowed,
          ...(change.main !== undefined || current.mainPending === true
            ? { mainPending: true as const }
            : {}),
          updatedAt: deps.now(),
        }
        await write(botId, next)
        return view(botId, next)
      }),
    markApplied: (botId, applied) =>
      deps.queue.run(async () => {
        const current = models.get(botId)
        if (current === undefined) return
        fastModeAllowedOf(botId, current)
        if (current.mainPending !== true) return
        if (!sameModelChoice(settingsOf(botId, current.roles).main, applied)) return
        const { mainPending: _pending, ...rest } = current
        await write(botId, { ...rest, updatedAt: deps.now() })
      }),
    setFastModeAllowed: (botId, allowed) =>
      deps.queue.run(async () => {
        const current = require(botId)
        const fastModeAllowed = fastModeAllowedOf(botId, current)
        if (fastModeAllowed === allowed) return view(botId, current)
        const next: BotModelsRecord = {
          ...current,
          fastModeAllowed: allowed,
          updatedAt: deps.now(),
        }
        await write(botId, next)
        return view(botId, next)
      }),
    discard: (botId) =>
      deps.queue.run(async () => {
        if (models.get(botId) === undefined) return
        await models.delete(botId)
        publish(botId)
      }),
    purge: (exists) =>
      deps.queue.run(async () => {
        for (const [botId] of [...models.entries()]) {
          if (exists(botId)) continue
          await models.delete(botId)
          publish(botId)
        }
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
