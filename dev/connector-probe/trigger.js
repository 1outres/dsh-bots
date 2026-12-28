import { mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs"
import { join } from "node:path"

const targetOf = (botId) => ({ kind: "bot", id: botId })

function entryOf(hub, target, connectorId) {
  return hub.entries.resolve(target).entries.find((item) => item.entry.connector === connectorId)
}

async function ensureEntry(hub, target, connectorId) {
  const existing = entryOf(hub, target, connectorId)
  if (existing !== undefined) return existing
  const result = await hub.entries.add({
    source: { id: "catalog", input: { connector: connectorId } },
    scope: { kind: "target", target },
    base: { accounts: [], settings: {}, permissions: {} },
  })
  if (!result.ok) throw new Error(`could not add ${connectorId}: ${JSON.stringify(result.refusal)}`)
  const added = entryOf(hub, target, connectorId)
  if (added === undefined) throw new Error(`the added ${connectorId} entry is not visible`)
  return added
}

function statesOf(hub, target) {
  return hub.entries.resolve(target).entries.map((item) => ({
    entry: item.entry.id,
    connector: item.entry.connector,
    name: item.name,
    enabled: item.switch.on,
    active: item.active,
    readiness: hub.readiness.readiness(target, item.entry.id),
    values: item.values,
    blocks: item.blocks,
  }))
}

async function handle(bot, hub, record, request) {
  const target = targetOf(request.botId)
  switch (request.op) {
    case "enable": {
      const entry = await ensureEntry(hub, target, request.connectorId)
      const current = hub.entries.override(target, entry.entry.id) ?? {}
      const result = await hub.entries.setOverride(target, entry.entry.id, {
        ...current,
        enabled: request.enabled,
        ...(request.values === undefined ? {} : { settings: request.values }),
      })
      record({ op: "enable", entry: entry.entry.id, result, states: statesOf(hub, target) })
      return
    }
    case "states":
      record({ op: "states", states: statesOf(hub, target) })
      return
    case "retry": {
      const entry = entryOf(hub, target, request.connectorId)
      if (entry === undefined)
        throw new Error(`bot "${request.botId}" has no ${request.connectorId} entry`)
      await hub.readiness.retry(target, entry.entry.id)
      record({
        op: "retry",
        entry: entry.entry.id,
        readiness: hub.readiness.readiness(target, entry.entry.id),
      })
      return
    }
    case "permission": {
      const entry = entryOf(hub, target, request.connectorId ?? "probe")
      if (entry === undefined)
        throw new Error(`bot "${request.botId}" has no ${request.connectorId ?? "probe"} entry`)
      const current = hub.entries.override(target, entry.entry.id) ?? {}
      const permissions = { ...(current.permissions ?? {}) }
      if (request.permission === null) delete permissions[request.tool]
      else permissions[request.tool] = { permission: request.permission }
      const next = { ...current }
      if (Object.keys(permissions).length === 0) delete next.permissions
      else next.permissions = permissions
      const result = await hub.entries.setOverride(
        target,
        entry.entry.id,
        Object.keys(next).length === 0 ? undefined : next,
      )
      record({ op: "permission", entry: entry.entry.id, result, states: statesOf(hub, target) })
      return
    }
    case "list":
      record({ op: "list", actions: bot.connectorActions(request.botId) })
      return
    default:
      record({ op: request.op, error: "unknown op" })
  }
}

export function watchTriggers(ctx, { bot, hub, dir, record }) {
  mkdirSync(join(dir, "trigger"), { recursive: true })
  mkdirSync(join(dir, "done"), { recursive: true })
  ctx.effect(
    () =>
      bot.onConnectorActionChange(({ action }) =>
        record({ op: "change", id: action.id, state: action.status.state }),
      ),
    "connector-probe: action changes",
  )
  ctx.effect(
    () =>
      hub.readiness.subscribe((target, entryId) =>
        record({
          op: "readiness",
          botId: target.id,
          entryId,
          readiness: hub.readiness.readiness(target, entryId),
        }),
      ),
    "connector-probe: readiness changes",
  )
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      for (const file of readdirSync(join(dir, "trigger"))
        .filter((f) => f.endsWith(".json"))
        .sort()) {
        const path = join(dir, "trigger", file)
        const request = JSON.parse(readFileSync(path, "utf8"))
        renameSync(path, join(dir, "done", file))
        try {
          await handle(bot, hub, record, request)
        } catch (error) {
          record({ op: request.op, file, thrown: String(error?.stack ?? error) })
        }
      }
    } finally {
      busy = false
    }
  }, 500)
  ctx.effect(() => () => clearInterval(timer), "connector-probe: trigger poll")
}
