import { checkTargetContract } from "@loutres/dsh-bot-core"
import { probeConnectors } from "./connectors.js"
import { discard, fileJournal } from "./journal.js"
import { watchTriggers } from "./trigger.js"

export const name = "connector-probe"
export const inject = ["bot", "connectorHub"]

const readEnvironment = (env) => ({
  dir: env.CONNECTOR_PROBE_DIR,
  minMemoryMiB:
    env.CONNECTOR_PROBE_MIN_MEMORY_MIB === undefined
      ? undefined
      : Number(env.CONNECTOR_PROBE_MIN_MEMORY_MIB),
  manyTools: env.CONNECTOR_PROBE_MANY_TOOLS === "1",
})

function serviceOf(ctx, name) {
  const service = ctx.get(name)
  if (service === undefined) throw new Error(`the "${name}" service is not available; inject it`)
  return service
}

export function apply(ctx) {
  const bot = serviceOf(ctx, "bot")
  const hub = serviceOf(ctx, "connectorHub")
  checkTargetContract(hub)
  const { dir, minMemoryMiB, manyTools } = readEnvironment(process.env)
  const record = dir === undefined ? discard : fileJournal(dir)
  for (const connector of probeConnectors({ record, manyTools }))
    ctx.effect(() => hub.registerConnector(connector), `connector-probe: ${connector.id}`)
  if (minMemoryMiB !== undefined)
    ctx.effect(
      () => bot.registerConnectorMinimum("probe", { memoryMiB: minMemoryMiB }),
      "connector-probe: minimum VM spec",
    )
  if (dir === undefined) return
  watchTriggers(ctx, { bot, hub, dir, record })
  record({ op: "loaded" })
}
