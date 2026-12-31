import type { BotExitRecords } from "../../exits-contract"
import {
  type BotRoute,
  type BotRouteRecord,
  chooseRoute,
  type ExitChange,
  type ExitRecord,
  holdBot,
} from "../../shared/exits"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { ExitsMetaRecord } from "./domain"

const MIGRATION = "routes"
const DIRECT: BotRoute = { kind: "direct" }

const isEmpty = (table: Pick<BotTable<unknown>, "entries">): boolean => {
  for (const _ of table.entries()) return false
  return true
}

export interface ExitStoreDeps {
  readonly exits: BotTable<ExitRecord>
  readonly exitRoutes: BotTable<BotRouteRecord>
  readonly exitsMeta: BotTable<ExitsMetaRecord>
  readonly queue: WriteQueue
  now(): number
}

export interface ExitStore extends BotExitRecords {
  migrate(botIds: Iterable<string>): Promise<void>
  create(botId: string): Promise<void>
  discard(botId: string): Promise<void>
  choose(botId: string, route: BotRoute, heldExit: string | null): Promise<BotRouteRecord>
  purge(exists: (botId: string) => boolean): Promise<void>
}

export function createExitStore(deps: ExitStoreDeps): ExitStore {
  const { exits, exitRoutes, exitsMeta, queue } = deps
  const listeners = new Set<(change: ExitChange) => void>()
  const tell = (change: ExitChange) => {
    for (const listener of [...listeners]) listener(change)
  }

  const requireExit = (exitId: string): ExitRecord => {
    const record = exits.get(exitId)
    if (record === undefined) throw new Error(`there is no exit "${exitId}"`)
    return record
  }

  const usersOf = (exitId: string, record: ExitRecord): readonly string[] => {
    const users = new Set(record.links.map((link) => link.botId))
    for (const [botId, { route }] of exitRoutes.entries()) {
      if (route.kind === "exit" && route.exitId === exitId) users.add(botId)
    }
    return [...users].sort()
  }

  const putRoute = async (botId: string, record: BotRouteRecord): Promise<BotRouteRecord> => {
    await exitRoutes.put(botId, record)
    tell({ kind: "route", botId })
    return record
  }

  const direct = (): BotRouteRecord =>
    chooseRoute(undefined, DIRECT, { heldExit: null, now: deps.now() })

  return {
    exits: () => new Map(exits.entries()),
    route: (botId) => exitRoutes.get(botId),

    migrate: (botIds) =>
      queue.run(async () => {
        const mark = exitsMeta.get(MIGRATION)
        if (mark?.state === "done") return
        if (mark !== undefined || (isEmpty(exits) && isEmpty(exitRoutes))) {
          await exitsMeta.put(MIGRATION, { state: "started", at: deps.now() })
          for (const botId of botIds) {
            if (exitRoutes.get(botId) === undefined) await putRoute(botId, direct())
          }
        }
        await exitsMeta.put(MIGRATION, { state: "done", at: deps.now() })
      }),

    create: (botId) =>
      queue.run(async () => {
        if (exitRoutes.get(botId) !== undefined) {
          throw new Error(`bot "${botId}" already has a route`)
        }
        await putRoute(botId, direct())
      }),

    discard: (botId) =>
      queue.run(async () => {
        await exitRoutes.delete(botId)
        tell({ kind: "route", botId })
      }),

    choose: (botId, route, heldExit) =>
      queue.run(() => {
        if (route.kind === "exit") requireExit(route.exitId)
        return putRoute(
          botId,
          chooseRoute(exitRoutes.get(botId), route, { heldExit, now: deps.now() }),
        )
      }),

    holdBot: (botId, reason) =>
      queue.run(async () => {
        const record = exitRoutes.get(botId)
        if (record === undefined) throw new Error(`bot "${botId}" has no route`)
        await putRoute(botId, holdBot(record, { reason, at: deps.now() }))
      }),

    addExit: (exitId, record) =>
      queue.run(async () => {
        if (exits.get(exitId) !== undefined) throw new Error(`exit "${exitId}" already exists`)
        await exits.put(exitId, record)
        tell({ kind: "exit", exitId })
      }),

    changeExit: (exitId, change) =>
      queue.run(async () => {
        const next = change(requireExit(exitId))
        await exits.put(exitId, next)
        tell({ kind: "exit", exitId })
        return next
      }),

    removeExit: (exitId) =>
      queue.run(async () => {
        const users = usersOf(exitId, requireExit(exitId))
        if (users.length > 0) {
          throw new Error(`exit "${exitId}" is still used by ${users.join(", ")}`)
        }
        await exits.delete(exitId)
        tell({ kind: "exit", exitId })
      }),

    purge: (exists) =>
      queue.run(async () => {
        for (const botId of [...exitRoutes.entries()].map(([id]) => id)) {
          if (!exists(botId)) await exitRoutes.delete(botId)
        }
      }),

    subscribe(listener) {
      const entry = (change: ExitChange) => listener(change)
      listeners.add(entry)
      return () => {
        listeners.delete(entry)
      }
    },
  }
}
