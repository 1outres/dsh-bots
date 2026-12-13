import type {
  Bot,
  BotConnectionProvider,
  BotConnector,
  McpServerDefinition,
} from "@loutres/dsh-bot-core"
import { mcpProviderIdOf } from "@loutres/dsh-bot-core"
import type { McpServerRecord } from "./definition"

export interface McpRegistration {
  readonly connector: BotConnector<unknown, unknown>
  close(): Promise<void>
}

export interface McpRegistrarDeps {
  readonly bot: Pick<
    Bot,
    | "registerConnector"
    | "registerConnectionProvider"
    | "forgetConnector"
    | "forgetConnectionProvider"
  >
  readonly build: (record: McpServerRecord) => McpRegistration
  readonly provider: (record: McpServerRecord) => BotConnectionProvider
}

interface TrackedProvider {
  readonly key: string
  readonly stop: () => void
}

interface TrackedConnector {
  readonly key: string
  readonly stop: () => void
  readonly close: () => Promise<void>
}

interface Tracked {
  provider?: TrackedProvider
  connector?: TrackedConnector
}

export interface McpRegistrar {
  sync(record: McpServerRecord): Promise<void>
  forgetProvider(id: string): Promise<void>
  remove(record: McpServerRecord): Promise<void>
  dispose(): Promise<void>
}

const providerKeyOf = (record: McpServerRecord): string | undefined => {
  const { definition } = record
  switch (definition.auth.kind) {
    case "header":
      return JSON.stringify({
        kind: "header",
        transport: definition.transport,
        header: definition.auth.header,
      })
    case "oauth":
      return JSON.stringify({
        kind: "oauth",
        transport: definition.transport,
        oauth: record.oauth,
        scopes: definition.auth.scopes,
      })
    case "none":
      return definition.transport.kind === "stdio" && definition.transport.accountEnv.length > 0
        ? JSON.stringify({ kind: "secret", transport: definition.transport })
        : undefined
  }
}

const connectorKeyOf = (definition: McpServerDefinition): string | undefined =>
  definition.state === "draft"
    ? undefined
    : JSON.stringify({
        name: definition.name,
        sessions: definition.sessions,
        transport: definition.transport,
        auth: definition.auth,
        tools: definition.tools,
        state: definition.state,
      })

export function createMcpRegistrar(deps: McpRegistrarDeps): McpRegistrar {
  const tracked = new Map<string, Tracked>()

  const stopConnector = async (entry: TrackedConnector | undefined): Promise<void> => {
    if (entry === undefined) return
    entry.stop()
    await entry.close()
  }

  return {
    async sync(record) {
      const definition = record.definition
      const id = definition.id
      const entry = tracked.get(id) ?? {}
      tracked.set(id, entry)
      const providerKey = providerKeyOf(record)
      if (entry.provider?.key !== providerKey) {
        entry.provider?.stop()
        entry.provider = undefined
        if (providerKey !== undefined) {
          entry.provider = {
            key: providerKey,
            stop: deps.bot.registerConnectionProvider(deps.provider(record)),
          }
        }
      }
      const connectorKey = connectorKeyOf(definition)
      if (entry.connector?.key !== connectorKey) {
        const previous = entry.connector
        entry.connector = undefined
        await stopConnector(previous)
        if (connectorKey !== undefined) {
          const built = deps.build(record)
          let stop: () => void
          try {
            stop = deps.bot.registerConnector(built.connector as BotConnector<unknown, unknown>)
          } catch (error) {
            await built.close()
            throw error
          }
          entry.connector = { key: connectorKey, stop, close: () => built.close() }
        }
      }
    },
    async forgetProvider(id) {
      const entry = tracked.get(id)
      entry?.provider?.stop()
      if (entry !== undefined) entry.provider = undefined
      await deps.bot.forgetConnectionProvider(mcpProviderIdOf(id))
    },
    async remove(record) {
      const definition = record.definition
      const id = definition.id
      const entry = tracked.get(id)
      tracked.delete(id)
      await stopConnector(entry?.connector)
      entry?.provider?.stop()
      await deps.bot.forgetConnector(id)
      await deps.bot.forgetConnectionProvider(mcpProviderIdOf(id))
    },
    async dispose() {
      const all = [...tracked.values()]
      tracked.clear()
      for (const entry of all) {
        entry.provider?.stop()
        await stopConnector(entry.connector)
      }
    },
  }
}
