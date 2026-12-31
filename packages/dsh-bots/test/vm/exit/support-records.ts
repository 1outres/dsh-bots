import type { BotExitRecords, BotRoute, BotRouteRecord, ExitRecord } from "@loutres/dsh-bot-core"

export const routeRecord = (
  route: BotRoute,
  releasedFrom: string | null = null,
): BotRouteRecord => {
  const stamp = { hold: null, revision: 1, updatedAt: 1 }
  return route.kind === "direct"
    ? { route, releasedFrom, ...stamp }
    : { route, releasedFrom: null, ...stamp }
}

export function fakeRecords() {
  const exits = new Map<string, ExitRecord>()
  const routes = new Map<string, BotRouteRecord>()
  const required = (exitId: string) => {
    const found = exits.get(exitId)
    if (found === undefined) throw new Error(`there is no exit "${exitId}"`)
    return found
  }
  const records: BotExitRecords = {
    exits: () => new Map(exits),
    route: (botId) => routes.get(botId),
    async addExit(exitId, record) {
      exits.set(exitId, record)
    },
    async changeExit(exitId, change) {
      const next = change(required(exitId))
      exits.set(exitId, next)
      return next
    },
    async removeExit(exitId) {
      const users = [
        ...required(exitId).links.map((link) => link.botId),
        ...[...routes].flatMap(([botId, { route }]) =>
          route.kind === "exit" && route.exitId === exitId ? [botId] : [],
        ),
      ]
      if (users.length > 0) throw new Error(`the exit is still used by ${users.join(", ")}`)
      exits.delete(exitId)
    },
    async holdBot(botId, reason) {
      const record = routes.get(botId)
      if (record === undefined) throw new Error("no route")
      routes.set(botId, { ...record, hold: record.hold ?? { reason, at: 1 } })
    },
    subscribe: () => () => {},
  }
  return { records, exits, routes }
}
