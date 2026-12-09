import {
  CONNECTOR_PERMISSIONS,
  type ConnectorPermission,
  type McpOAuthDiscovery,
  type McpPinnedTool,
  type McpProblemText,
  type McpProblemTopic,
  type McpServerDefinition,
  type McpServerProblem,
  type McpServersBackend,
  type McpServersSnapshot,
  type McpServerView,
  type McpToolDifference,
  type McpToolLoadSource,
  mcpProviderIdOf,
  mcpToolUsable,
  type OAuthClientView,
  signInOriginOf,
} from "@1outres/dsh-bot-core"
import type { McpTool } from "@1outres/dsh-bot-core/mcp"
import { z } from "zod"
import {
  applyChange,
  definitionOf,
  type McpServerRecord,
  parseChange,
  parseCreate,
} from "./definition"
import { discoverOAuth } from "./discovery"
import { mcpFailureOf } from "./failures"
import type { McpLoader } from "./loader"
import { createOperationLock } from "./operations"
import type { McpRegistrar } from "./registrar"
import type { McpFetch } from "./sender"
import type { McpStore } from "./store"
import { clientRegistrationText, discoveryText, loadProblemText, registrationText } from "./texts"
import { planTools, toolDifferences, toolsMatch } from "./tools"

const sourceSchema = z.union([
  z.strictObject({ kind: z.literal("host") }),
  z.strictObject({ kind: z.literal("account"), connectionId: z.string().min(1) }),
  z.strictObject({
    kind: z.literal("bot"),
    botId: z.string().min(1),
    connectionId: z.string().min(1).optional(),
  }),
])

const permissionsSchema = z.record(z.string().min(1), z.enum(CONNECTOR_PERMISSIONS))

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const problemAbout = (topic: McpProblemTopic, text: McpProblemText): McpServerProblem => ({
  topic,
  ...text,
})

export interface McpServersDeps {
  readonly store: McpStore
  readonly registrar: McpRegistrar
  readonly loader: McpLoader
  readonly connectionClient: (providerId: string) => OAuthClientView
  readonly registerClient: (providerId: string, origin: string) => Promise<OAuthClientView>
  readonly forgetClient: (providerId: string) => Promise<void>
  readonly fetch: McpFetch
  readonly connectorIds: () => readonly string[]
  readonly now: () => number
  readonly warn: (message: string) => void
}

const DISCOVERY_TIMEOUT_MS = 60_000

export interface McpServers extends McpServersBackend {
  start(): Promise<void>
  dispose(): Promise<void>
  toolsChanged(id: string, tools: readonly McpTool[]): void
}

const parseSource = (input: unknown): McpToolLoadSource => {
  const parsed = sourceSchema.safeParse(input)
  if (!parsed.success) throw new Error("the source must be the host, one account or one bot")
  const source = parsed.data
  if (source.kind !== "bot") return source
  return source.connectionId === undefined
    ? { kind: "bot", botId: source.botId }
    : { kind: "bot", botId: source.botId, connectionId: source.connectionId }
}

const parsePermission = (input: unknown): ConnectorPermission => {
  if (typeof input !== "string" || !(CONNECTOR_PERMISSIONS as readonly string[]).includes(input)) {
    throw new Error(`the permission must be one of ${CONNECTOR_PERMISSIONS.join(", ")}`)
  }
  return input as ConnectorPermission
}

const parsePermissions = (input: unknown): Readonly<Record<string, ConnectorPermission>> => {
  const parsed = permissionsSchema.safeParse(input)
  if (!parsed.success) throw new Error("the permissions must name each tool and its permission")
  return parsed.data
}

const failureOf = (error: unknown): Error =>
  error instanceof Error ? error : new Error(messageOf(error))

export function createMcpServers(deps: McpServersDeps): McpServers {
  const lock = createOperationLock()
  const loaded = new Map<string, readonly McpPinnedTool[]>()
  const differences = new Map<string, readonly McpToolDifference[]>()
  const problems = new Map<string, McpServerProblem>()
  const registrationProblems = new Map<string, McpServerProblem>()
  const listeners = new Set<() => void>()
  let stopStore: (() => void) | undefined

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        deps.warn(`bot-connector-mcp: a listener failed: ${messageOf(error)}`)
      }
    }
  }

  const view = (record: McpServerRecord): McpServerView => {
    const { definition } = record
    const id = definition.id
    const read = loaded.get(id)
    const changed = differences.get(id)
    const problem = registrationProblems.get(id) ?? problems.get(id)
    const client =
      definition.auth.kind === "oauth" ? deps.connectionClient(mcpProviderIdOf(id)) : undefined
    return {
      ...definition,
      ...(record.oauth === undefined ? {} : { oauth: record.oauth }),
      ...(client === undefined
        ? {}
        : {
            client: {
              kind: client.kind,
              ...(client.clientId === undefined ? {} : { clientId: client.clientId }),
              secretSet: client.secretSet,
              configured: client.configured,
            },
          }),
      ...(read === undefined ? {} : { loaded: read }),
      ...(changed === undefined ? {} : { differences: changed }),
      ...(problem === undefined ? {} : { problem }),
    }
  }

  const withOAuth = (
    record: McpServerRecord,
    oauth: McpOAuthDiscovery | undefined,
  ): McpServerRecord => {
    const { oauth: _previous, ...rest } = record
    return oauth === undefined ? rest : { ...rest, oauth }
  }

  const discoverOf = (definition: McpServerDefinition): Promise<McpOAuthDiscovery> => {
    if (definition.transport.kind !== "http" || definition.auth.kind !== "oauth") {
      throw new Error("only an MCP server that signs in with OAuth has an authorization server")
    }
    return discoverOAuth({
      fetch: deps.fetch,
      serverUrl: definition.transport.url,
      scopes: definition.auth.scopes,
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      now: deps.now,
    })
  }

  const snapshot = (): McpServersSnapshot => ({
    available: true,
    servers: deps.store.list().map(view),
  })

  const requireRecord = (id: unknown): McpServerRecord => {
    if (typeof id !== "string") throw new Error("the server id must be text")
    const record = deps.store.get(id)
    if (record === undefined) throw new Error(`there is no MCP server "${id}"`)
    return record
  }

  const forgetNotes = (id: string) => {
    loaded.delete(id)
    differences.delete(id)
    problems.delete(id)
    registrationProblems.delete(id)
  }

  const reporting = async <T>(
    id: string,
    topic: McpProblemTopic,
    textOf: (error: unknown) => McpProblemText,
    work: () => Promise<T>,
  ): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      problems.set(id, problemAbout(topic, textOf(error)))
      notify()
      throw failureOf(error)
    }
  }

  const register = async (record: McpServerRecord) => {
    const id = record.definition.id
    try {
      await deps.registrar.sync(record)
      registrationProblems.delete(id)
    } catch (error) {
      registrationProblems.set(id, problemAbout("connector", registrationText(messageOf(error))))
      notify()
      throw error
    }
  }

  const save = async (next: McpServerRecord, previous?: McpServerRecord) => {
    await register(next)
    try {
      await deps.store.put(next)
    } catch (error) {
      const undo = previous === undefined ? deps.registrar.remove(next) : register(previous)
      await undo.catch((failure: unknown) => {
        deps.warn(
          `bot-connector-mcp: could not undo the registration of "${next.definition.id}": ${messageOf(failure)}`,
        )
      })
      throw error
    }
  }

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async start() {
      return lock.run(async () => {
        stopStore = deps.store.subscribe(notify)
        for (const record of deps.store.list()) {
          try {
            await register(record)
          } catch (error) {
            deps.warn(
              `bot-connector-mcp: could not register "${record.definition.id}": ${messageOf(error)}`,
            )
          }
        }
        notify()
      })
    },
    async dispose() {
      return lock.run(async () => {
        stopStore?.()
        stopStore = undefined
        await deps.registrar.dispose()
      })
    },
    async create(input) {
      return lock.run(async () => {
        const create = parseCreate(input)
        if (deps.store.get(create.id) !== undefined) {
          throw new Error(`an MCP server "${create.id}" is already added`)
        }
        if (deps.connectorIds().includes(create.id)) {
          throw new Error(`connector "${create.id}" is already registered`)
        }
        const definition = definitionOf(create)
        const oauth = definition.auth.kind === "oauth" ? await discoverOf(definition) : undefined
        const record = withOAuth({ definition, carried: [], updatedAt: deps.now() }, oauth)
        await save(record)
        return view(record)
      })
    },
    async update(id, change) {
      return lock.run(async () => {
        const record = requireRecord(id)
        const parsed = parseChange(change)
        const result = applyChange(record, parsed, deps.now())
        if (result.reopened) forgetNotes(record.definition.id)
        try {
          const { definition } = result.record
          const oauth =
            definition.auth.kind !== "oauth"
              ? undefined
              : result.reopened || record.oauth === undefined
                ? await discoverOf(definition)
                : record.oauth
          const next = withOAuth(result.record, oauth)
          if (result.authChanged) await deps.registrar.forgetProvider(record.definition.id)
          await save(next, record)
          if (result.authChanged) await deps.forgetClient(mcpProviderIdOf(record.definition.id))
          return view(next)
        } catch (error) {
          if (result.authChanged) {
            await register(record).catch((failure: unknown) => {
              deps.warn(
                `bot-connector-mcp: could not register "${record.definition.id}" again: ${messageOf(failure)}`,
              )
            })
          }
          throw error
        }
      })
    },
    async discover(id) {
      return lock.run(async () => {
        const record = requireRecord(id)
        const oauth = await reporting(
          record.definition.id,
          "authorization",
          (error) => discoveryText(messageOf(error)),
          async () => discoverOf(record.definition),
        )
        const next = withOAuth({ ...record, updatedAt: deps.now() }, oauth)
        await save(next, record)
        problems.delete(record.definition.id)
        notify()
        return view(next)
      })
    },
    async registerClient(id, origin) {
      return lock.run(async () => {
        const record = requireRecord(id)
        await reporting(
          record.definition.id,
          "authorization",
          (error) => clientRegistrationText(messageOf(error)),
          async () => {
            if (record.definition.auth.kind !== "oauth") {
              throw new Error("this MCP server does not sign in with OAuth")
            }
            await deps.registerClient(mcpProviderIdOf(record.definition.id), signInOriginOf(origin))
          },
        )
        problems.delete(record.definition.id)
        notify()
        return view(requireRecord(id))
      })
    },
    async deleteServer(id) {
      return lock.run(async () => {
        const record = requireRecord(id)
        await deps.registrar.remove(record)
        if (record.definition.auth.kind === "oauth") {
          await deps.forgetClient(mcpProviderIdOf(record.definition.id))
        }
        await deps.store.remove(record.definition.id)
        forgetNotes(record.definition.id)
        notify()
        return snapshot()
      })
    },
    async loadTools(id, source) {
      return lock.run(async () => {
        const record = requireRecord(id)
        return reporting(
          record.definition.id,
          "tools",
          (error) => loadProblemText(mcpFailureOf(error)),
          async () => {
            const tools = await deps.loader.list(record.definition, parseSource(source))
            const previous =
              record.definition.tools.length > 0 ? record.definition.tools : record.carried
            const planned = planTools(record.definition.id, tools, previous)
            loaded.set(record.definition.id, planned)
            problems.delete(record.definition.id)
            if (record.definition.state === "changed") {
              differences.set(
                record.definition.id,
                toolDifferences(record.definition.tools, planned),
              )
            }
            notify()
            return view(requireRecord(id))
          },
        )
      })
    },
    async pin(id, permissions) {
      return lock.run(async () => {
        const record = requireRecord(id)
        const planned = loaded.get(record.definition.id)
        if (planned === undefined) throw new Error("load the tools before you save them")
        const parsed = parsePermissions(permissions)
        for (const mcpName of Object.keys(parsed)) {
          if (!planned.some((tool) => tool.mcpName === mcpName && mcpToolUsable(tool))) {
            throw new Error(`"${mcpName}" is not a tool this server can use`)
          }
        }
        const tools = planned.map((tool): McpPinnedTool => {
          if (!mcpToolUsable(tool)) return tool
          const chosen = parsed[tool.mcpName]
          if (chosen === undefined) throw new Error(`the tool "${tool.name}" has no permission`)
          return { ...tool, permission: chosen }
        })
        const next: McpServerRecord = {
          ...record,
          definition: { ...record.definition, tools, state: "active" },
          carried: [],
          updatedAt: deps.now(),
        }
        await save(next, record)
        forgetNotes(record.definition.id)
        return view(next)
      })
    },
    async setDefaultPermission(id, mcpName, permission) {
      return lock.run(async () => {
        const record = requireRecord(id)
        if (record.definition.state !== "active") {
          throw new Error("only an active MCP server has default permissions")
        }
        if (typeof mcpName !== "string") throw new Error("the tool must be a name")
        const wanted = parsePermission(permission)
        const target = record.definition.tools.find(
          (entry) => entry.mcpName === mcpName && mcpToolUsable(entry),
        )
        if (target === undefined || !mcpToolUsable(target)) {
          throw new Error(`"${mcpName}" is not a tool of this server`)
        }
        const tools = record.definition.tools.map(
          (entry): McpPinnedTool => (entry === target ? { ...target, permission: wanted } : entry),
        )
        const next: McpServerRecord = {
          ...record,
          definition: { ...record.definition, tools },
          updatedAt: deps.now(),
        }
        await save(next, record)
        return view(next)
      })
    },
    toolsChanged(id, tools) {
      void lock.run(async () => {
        const record = deps.store.get(id)
        if (record === undefined) return
        if (toolsMatch(id, record.definition.tools, tools)) return
        const planned = planTools(id, tools, record.definition.tools)
        loaded.set(id, planned)
        differences.set(id, toolDifferences(record.definition.tools, planned))
        const next: McpServerRecord = {
          ...record,
          definition: { ...record.definition, state: "changed" },
          carried: record.definition.tools,
          updatedAt: deps.now(),
        }
        try {
          await save(next, record)
        } catch (error) {
          deps.warn(`bot-connector-mcp: could not mark "${id}" as changed: ${messageOf(error)}`)
        }
      })
    },
  }
}
