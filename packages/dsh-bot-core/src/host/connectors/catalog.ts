import { type JsonSchemaNode, validateJsonSchemaValue } from "@deepseek-ai/dsh-tools"
import {
  type BotConnectorRun,
  type BotConnectorToolDefinition,
  DEFAULT_ASK_TTL_MS,
  DEFAULT_ASK_WAIT_MS,
  DEFAULT_RESULT_CHARS,
  MAX_ASK_TTL_MS,
  MAX_ASK_WAIT_MS,
  MAX_RESULT_CHARS,
  type RegisteredConnector,
} from "../../connector-contract"
import {
  BOT_CREATION_OPTIONS,
  CONNECTOR_PANEL_ICONS,
  CONNECTOR_PANEL_PRESENTATIONS,
  CONNECTOR_PERMISSIONS,
  CONNECTOR_SESSIONS,
  CONNECTOR_SUBJECT_KINDS,
  CONNECTOR_TOOL_FILES,
  type ConnectorJson,
  type ConnectorPermission,
  type ConnectorSubject,
  type ConnectorSubjectKind,
  connectorSettingsProblem,
  connectorToolName,
  isBotCreationOption,
  isConnectorPanelIcon,
  isConnectorPanelPresentation,
  isConnectorSubjectKind,
} from "../../shared/connectors"
import { BOT_ENVIRONMENT_SPEC_KEYS } from "../../shared/environment"
import { type ArgumentsCheck, compileArguments } from "./arguments"
import { closesRequirementCycle } from "./requirements"

const ID = /^[a-z][a-z0-9_]*$/
const RESERVED_ID = "connector"
const MAX_TOOL_NAME = 64
const EXCLUSIVE = /^[a-z][a-z0-9_-]*$/

export type CatalogToolDefinition = BotConnectorToolDefinition<BotConnectorRun<unknown>>

export type CatalogConnector = RegisteredConnector

export interface CatalogTool {
  readonly connector: CatalogConnector
  readonly tool: CatalogToolDefinition
  readonly name: string
  readonly waitMs: number
  readonly ttlMs: number
  readonly maxResultChars: number
  readonly schema: JsonSchemaNode
  readonly check: ArgumentsCheck
  split(args: ConnectorJson): CallArguments
}

export interface CallArguments {
  readonly account?: string
  readonly own: ConnectorJson
}

export const ACCOUNT_ARGUMENT = "account"

export const ACCOUNTS_TOOL = "accounts"
export const EVENTS_LIST_TOOL = "events_list"
export const EVENTS_ACK_TOOL = "events_ack"

const EVENT_KIND = /^[a-z][a-z0-9_.-]*$/
const MIN_EVENT_INTERVAL_MS = 10_000
const MAX_EVENT_INTERVAL_MS = 24 * 60 * 60_000
const PROVIDER = /^[a-z][a-z0-9-]*$/

const isFunction = (value: unknown) => typeof value === "function"
const nonEmpty = (value: unknown) => typeof value === "string" && value.trim() !== ""

function timingProblem(tool: CatalogToolDefinition): string | undefined {
  const { ask } = tool
  if (ask === undefined) return undefined
  const waitMs = ask.waitMs ?? DEFAULT_ASK_WAIT_MS
  const ttlMs = ask.ttlMs ?? DEFAULT_ASK_TTL_MS
  if (!Number.isSafeInteger(waitMs) || waitMs < 0 || waitMs > MAX_ASK_WAIT_MS) {
    return `ask.waitMs must be an integer from 0 to ${MAX_ASK_WAIT_MS}`
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= waitMs || ttlMs > MAX_ASK_TTL_MS) {
    return `ask.ttlMs must be an integer above ask.waitMs and at most ${MAX_ASK_TTL_MS}`
  }
  return undefined
}

function permissionProblem(permission: unknown): string | undefined {
  if (typeof permission === "string") {
    return CONNECTOR_PERMISSIONS.includes(permission as ConnectorPermission)
      ? undefined
      : `has permission ${JSON.stringify(permission)}, not one of ${CONNECTOR_PERMISSIONS.join(", ")} or an object with bot and workspace`
  }
  if (typeof permission !== "object" || permission === null || Array.isArray(permission)) {
    return `has permission ${JSON.stringify(permission)}, not one of ${CONNECTOR_PERMISSIONS.join(", ")} or an object with bot and workspace`
  }
  const given = permission as Readonly<Record<string, unknown>>
  const key = Object.keys(given).find((name) => name !== "bot" && name !== "workspace")
  if (key !== undefined) return `has permission with "${key}", which is not bot or workspace`
  for (const subject of ["bot", "workspace"] as const) {
    if (!(subject in given)) return `has no permission for ${subject}`
    if (!CONNECTOR_PERMISSIONS.includes(given[subject] as ConnectorPermission)) {
      return `has permission ${subject} ${JSON.stringify(given[subject])}, not one of ${CONNECTOR_PERMISSIONS.join(", ")}`
    }
  }
  return undefined
}

function toolProblem(connectorId: string, tool: CatalogToolDefinition): string | undefined {
  if (typeof tool !== "object" || tool === null) return "is not a tool"
  if (typeof tool.name !== "string" || !ID.test(tool.name)) {
    return "has a name that is not lower-case letters, digits and _, starting with a letter"
  }
  const name = connectorToolName(connectorId, tool.name)
  if (name.length > MAX_TOOL_NAME) {
    return `makes the tool name "${name}", longer than ${MAX_TOOL_NAME} characters`
  }
  if (!nonEmpty(tool.description)) return "has no description"
  const permission = permissionProblem(tool.permission)
  if (permission !== undefined) return permission
  if (!isFunction(tool.preview) || !isFunction(tool.execute)) return "needs preview and execute"
  for (const hook of ["recheck", "snapshot"] as const) {
    if (tool[hook] !== undefined && !isFunction(tool[hook])) {
      return `has a ${hook} that is not a function`
    }
  }
  if (
    tool.exclusive !== undefined &&
    (typeof tool.exclusive !== "string" || !EXCLUSIVE.test(tool.exclusive))
  ) {
    return "has an exclusive key that is not lower-case letters, digits, _ and -"
  }
  if (
    tool.maxResultChars !== undefined &&
    (!Number.isSafeInteger(tool.maxResultChars) ||
      tool.maxResultChars < 1 ||
      tool.maxResultChars > MAX_RESULT_CHARS)
  ) {
    return `has maxResultChars that is not an integer from 1 to ${MAX_RESULT_CHARS}`
  }
  if (tool.readOnly !== undefined && typeof tool.readOnly !== "boolean") {
    return "has a readOnly that is not true or false"
  }
  if (tool.vault !== undefined && tool.vault !== true) return "has a vault that is not true"
  if (tool.vault === true && tool.snapshot !== undefined) {
    return "fills logins (vault) and has a snapshot; a snapshot runs before the owner decides, so it may not reach the logins"
  }
  if (tool.files !== undefined && !CONNECTOR_TOOL_FILES.includes(tool.files)) {
    return `has files ${JSON.stringify(tool.files)}, which is not ${CONNECTOR_TOOL_FILES.map((value) => JSON.stringify(value)).join(" or ")}`
  }
  const timing = timingProblem(tool)
  if (timing !== undefined) return timing
  try {
    compileArguments(tool)
  } catch (error) {
    return `has invalid parameters: ${error instanceof Error ? error.message : String(error)}`
  }
  return undefined
}

function minimumSpecProblem(minimumSpec: unknown): string | undefined {
  if (minimumSpec === undefined) return undefined
  if (typeof minimumSpec !== "object" || minimumSpec === null || Array.isArray(minimumSpec)) {
    return "has a minimumSpec that is not an object"
  }
  for (const [key, value] of Object.entries(minimumSpec)) {
    if (!(BOT_ENVIRONMENT_SPEC_KEYS as readonly string[]).includes(key)) {
      return `has a minimumSpec key "${key}" that is not one of ${BOT_ENVIRONMENT_SPEC_KEYS.join(", ")}`
    }
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
      return `has a minimumSpec ${key} that is not a positive integer`
    }
  }
  return undefined
}

function lifecycleProblem(connector: CatalogConnector): string | undefined {
  const { minimumSpec, preparation, attachment } = connector
  const spec = minimumSpecProblem(minimumSpec)
  if (spec !== undefined) return spec
  if (preparation !== undefined) {
    if (!isFunction(preparation.prepare)) return "has a preparation without prepare"
    if (preparation.unprepare !== undefined && !isFunction(preparation.unprepare)) {
      return "has an unprepare that is not a function"
    }
    if (
      preparation.hint !== undefined &&
      (typeof preparation.hint !== "object" || !nonEmpty(preparation.hint?.en))
    ) {
      return "has a preparation hint without English text"
    }
  }
  const { requires } = connector
  if (requires !== undefined) {
    if (!Array.isArray(requires) || requires.some((id) => typeof id !== "string" || !ID.test(id))) {
      return "has requires that are not connector ids"
    }
    if (new Set(requires).size !== requires.length) return "requires a connector twice"
    if (requires.includes(connector.id)) return "requires itself"
  }
  if (connector.creationOption !== undefined && !isBotCreationOption(connector.creationOption)) {
    return `has a creationOption that is not one of ${BOT_CREATION_OPTIONS.join(", ")}`
  }
  if (attachment !== undefined && !isFunction(attachment.open)) {
    return "has an attachment without open"
  }
  return undefined
}

function connectionsKindProblem(
  connections: NonNullable<CatalogConnector["connections"]>,
): string | undefined {
  switch (connections.kind) {
    case "oauth":
      if (
        !Array.isArray(connections.scopes) ||
        connections.scopes.length === 0 ||
        connections.scopes.some((scope) => typeof scope !== "string" || scope.trim() === "")
      ) {
        return "has connections without scopes"
      }
      return undefined
    case "managed":
    case "credential":
      if ("scopes" in connections) {
        return `has ${connections.kind} connections with scopes (only OAuth has scopes)`
      }
      return undefined
    default:
      return "has connections whose kind is not oauth, managed or credential"
  }
}

function accountsProblem(connector: CatalogConnector): string | undefined {
  const { connections, events } = connector
  if (connections !== undefined) {
    if (typeof connections !== "object" || connections === null)
      return "has connections that are not an object"
    if (typeof connections.provider !== "string" || !PROVIDER.test(connections.provider)) {
      return "has connections whose provider is not a provider id"
    }
    const kindProblem = connectionsKindProblem(connections)
    if (kindProblem !== undefined) return kindProblem
  }
  const { senders } = connector
  if (senders !== undefined) {
    if (connections === undefined)
      return "has senders but no connections (senders are an account's)"
    if (typeof senders !== "object" || senders === null || senders.kind !== "email") {
      return "has senders whose kind is not email"
    }
    if (!isFunction(senders.recipients)) return "has senders without recipients"
    const verification = (senders as { verification?: unknown }).verification
    if (
      typeof verification !== "object" ||
      verification === null ||
      !nonEmpty((verification as { en?: unknown }).en)
    ) {
      return "has senders without a verification text"
    }
  }
  if (events === undefined) return undefined
  if (connections === undefined) return "has events but no connections (events come from accounts)"
  if (!isFunction(events.poll)) return "has events without poll"
  if (events.delivery !== "notify" && events.delivery !== "queue") {
    return "has an events delivery that is not notify or queue"
  }
  if (
    !Number.isSafeInteger(events.intervalMs) ||
    events.intervalMs < MIN_EVENT_INTERVAL_MS ||
    events.intervalMs > MAX_EVENT_INTERVAL_MS
  ) {
    return `has an events intervalMs that is not an integer from ${MIN_EVENT_INTERVAL_MS} to ${MAX_EVENT_INTERVAL_MS}`
  }
  if (!Array.isArray(events.kinds) || events.kinds.length === 0) return "has events without kinds"
  for (const kind of events.kinds) {
    if (typeof kind.kind !== "string" || !EVENT_KIND.test(kind.kind)) {
      return "has an event kind that is not lower-case letters, digits, _, . and -"
    }
    if (typeof kind.label !== "object" || !nonEmpty(kind.label?.en)) {
      return `has event kind "${kind.kind}" without an English label`
    }
  }
  return undefined
}

const BOT_ONLY_PARTS = [
  "preparation",
  "attachment",
  "minimumSpec",
  "requires",
  "creationOption",
] as const

const SUBJECTS_TEXT = CONNECTOR_SUBJECT_KINDS.map((kind) => JSON.stringify(kind)).join(", ")

function subjectsProblem(connector: CatalogConnector): string | undefined {
  const subjects: unknown = connector.subjects
  if (!Array.isArray(subjects) || subjects.length === 0) {
    return `has no subjects: list ${SUBJECTS_TEXT} or both`
  }
  const seen = new Set<string>()
  for (const subject of subjects) {
    if (!isConnectorSubjectKind(subject)) {
      return `has the subject ${JSON.stringify(subject)}, which is not ${CONNECTOR_SUBJECT_KINDS.map((kind) => JSON.stringify(kind)).join(" or ")}`
    }
    if (seen.has(subject)) return `names the subject ${JSON.stringify(subject)} twice`
    seen.add(subject)
  }
  if (!seen.has("workspace")) return undefined
  if (connector.connections === undefined) {
    return "is for Workspaces but has no connections (a Workspace uses accounts)"
  }
  const part = BOT_ONLY_PARTS.find((key) => connector[key] !== undefined)
  return part === undefined ? undefined : `is for Workspaces but has ${part}, which only a bot has`
}

type ConnectorSubjects = { readonly subjects: readonly ConnectorSubjectKind[] }

export function servesWorkspaces(connector: ConnectorSubjects): boolean {
  return connector.subjects.includes("workspace")
}

export function servesBots(connector: ConnectorSubjects): boolean {
  return connector.subjects.includes("bot")
}

export function serves(connector: ConnectorSubjects, subject: ConnectorSubject): boolean {
  return subject.kind === "bot" ? servesBots(connector) : servesWorkspaces(connector)
}

const STREAM = /^[a-z][a-z0-9_-]*$/

function surfaceProblem(connector: CatalogConnector): string | undefined {
  const { panel, status } = connector
  if (panel !== undefined) {
    if (typeof panel !== "object" || panel === null) return "has a panel that is not an object"
    if (typeof panel.title !== "object" || !nonEmpty(panel.title?.en)) {
      return "has a panel without an English title"
    }
    if (!isConnectorPanelIcon(panel.icon)) {
      return `has a panel whose icon is not one of ${CONNECTOR_PANEL_ICONS.join(", ")}`
    }
    if (!isConnectorPanelPresentation(panel.presentation)) {
      return `has a panel whose presentation is not one of ${CONNECTOR_PANEL_PRESENTATIONS.join(", ")}`
    }
    if (!Array.isArray(panel.streams)) return "has a panel whose streams are not a list"
    const names = new Set<string>()
    for (const stream of panel.streams) {
      if (typeof stream?.name !== "string" || !STREAM.test(stream.name)) {
        return "has a panel stream whose name is not lower-case letters, digits, _ and -"
      }
      if (names.has(stream.name)) return `has the panel stream "${stream.name}" twice`
      names.add(stream.name)
      if (!isFunction(stream.parse) || !isFunction(stream.open)) {
        return `has the panel stream "${stream.name}" without parse and open`
      }
    }
  }
  if (status !== undefined && (!isFunction(status.read) || !isFunction(status.subscribe))) {
    return "has a status without read and subscribe"
  }
  return undefined
}

function reservedTools(connector: CatalogConnector): readonly string[] {
  return [
    ...(connector.connections === undefined ? [] : [ACCOUNTS_TOOL]),
    ...(connector.events === undefined ? [] : [EVENTS_LIST_TOOL, EVENTS_ACK_TOOL]),
  ]
}

function withAccount(connector: CatalogConnector, schema: JsonSchemaNode): JsonSchemaNode {
  if (connector.connections === undefined) return schema
  const node = schema as {
    readonly properties?: Readonly<Record<string, JsonSchemaNode>>
    readonly required?: readonly string[]
  }
  return {
    ...schema,
    properties: {
      [ACCOUNT_ARGUMENT]: {
        type: "string",
        description: `The account to act as: its email (or its label), as ${connectorToolName(connector.id, ACCOUNTS_TOOL)} lists them.`,
      },
      ...node.properties,
    },
    required: [ACCOUNT_ARGUMENT, ...(node.required ?? [])],
  } as JsonSchemaNode
}

export function connectorProblem(connector: CatalogConnector): string | undefined {
  if (typeof connector !== "object" || connector === null) return "the connector is not an object"
  if (typeof connector.id !== "string" || !ID.test(connector.id)) {
    return "the connector id must be lower-case letters, digits and _, starting with a letter"
  }
  const what = `connector "${connector.id}"`
  if (connector.id === RESERVED_ID)
    return `${what}: the id is bot-core's own (its connector_* tools)`
  if (!nonEmpty(connector.name)) return `${what} has no name`
  if (
    connector.description !== undefined &&
    (typeof connector.description !== "object" || !nonEmpty(connector.description?.en))
  ) {
    return `${what} has a description without English text`
  }
  if (!CONNECTOR_SESSIONS.includes(connector.sessions)) {
    return `${what}: sessions must be one of ${CONNECTOR_SESSIONS.join(", ")}`
  }
  const subjects = subjectsProblem(connector)
  if (subjects !== undefined) return `${what} ${subjects}`
  const settings = connectorSettingsProblem(connector.settings ?? [])
  if (settings !== undefined) return `${what}: ${settings}`
  const lifecycle = lifecycleProblem(connector)
  if (lifecycle !== undefined) return `${what} ${lifecycle}`
  const accounts = accountsProblem(connector)
  if (accounts !== undefined) return `${what} ${accounts}`
  const reserved = reservedTools(connector)
  const surface = surfaceProblem(connector)
  if (surface !== undefined) return `${what} ${surface}`
  if (!Array.isArray(connector.tools) || connector.tools.length === 0) {
    return `${what} has no tools`
  }
  const names = new Set<string>()
  for (const [index, tool] of connector.tools.entries()) {
    const problem = toolProblem(connector.id, tool)
    if (problem !== undefined) return `${what}: tool ${index + 1} ${problem}`
    if (names.has(tool.name)) return `${what}: tool "${tool.name}" is declared twice`
    if (reserved.includes(tool.name))
      return `${what}: tool "${tool.name}" is bot-core's own for this connector`
    if (tool.vault === true && servesWorkspaces(connector)) {
      return `${what}: tool "${tool.name}" fills logins (vault), which only a bot has, so the connector cannot be for Workspaces`
    }
    if (connector.connections !== undefined) {
      const { schema } = compileArguments(tool)
      const properties = (schema as { properties?: Record<string, unknown> }).properties ?? {}
      if (ACCOUNT_ARGUMENT in properties) {
        return `${what}: tool "${tool.name}" declares "${ACCOUNT_ARGUMENT}", which bot-core adds itself`
      }
    }
    names.add(tool.name)
  }
  return undefined
}

export interface ConnectorCatalog {
  register(connector: CatalogConnector): () => void
  list(): readonly CatalogConnector[]
  get(connectorId: string): CatalogConnector | undefined
  tools(): readonly CatalogTool[]
  tool(connectorId: string, tool: string): CatalogTool | undefined
  subscribe(listener: () => void): () => void
}

function catalogTools(connector: CatalogConnector): CatalogTool[] {
  return connector.tools.map((tool) => {
    const own = compileArguments(tool)
    const schema = withAccount(connector, own.schema)
    const accounts = connector.connections !== undefined
    return {
      connector,
      tool,
      name: connectorToolName(connector.id, tool.name),
      waitMs: tool.ask?.waitMs ?? DEFAULT_ASK_WAIT_MS,
      ttlMs: tool.ask?.ttlMs ?? DEFAULT_ASK_TTL_MS,
      maxResultChars: tool.maxResultChars ?? DEFAULT_RESULT_CHARS,
      schema,
      check: accounts ? (args) => validateJsonSchemaValue(schema, args, "arguments") : own.check,
      split(args) {
        if (!accounts || typeof args !== "object" || args === null || Array.isArray(args)) {
          return { own: args }
        }
        const { [ACCOUNT_ARGUMENT]: account, ...rest } = args as {
          readonly [key: string]: ConnectorJson
        }
        return typeof account === "string" ? { account, own: rest } : { own: rest }
      },
    }
  })
}

export function connectorToolNames(connector: CatalogConnector): readonly string[] {
  return [...connector.tools.map((tool) => tool.name), ...reservedTools(connector)].map((name) =>
    connectorToolName(connector.id, name),
  )
}

export function createConnectorCatalog(): ConnectorCatalog {
  const entries = new Map<string, { connector: CatalogConnector; tools: readonly CatalogTool[] }>()
  const listeners = new Set<() => void>()
  const publish = () => {
    for (const listener of [...listeners]) listener()
  }
  const all = () => [...entries.values()].flatMap((entry) => entry.tools)
  return {
    register(connector) {
      const problem = connectorProblem(connector)
      if (problem !== undefined) throw new Error(`bot-core: ${problem}`)
      if (entries.has(connector.id)) {
        throw new Error(`bot-core: connector "${connector.id}" is already registered`)
      }
      if (
        closesRequirementCycle(
          connector,
          [...entries.values()].map((entry) => entry.connector),
        )
      ) {
        throw new Error(
          `bot-core: connector "${connector.id}" requires a connector that requires it`,
        )
      }
      const tools = catalogTools(connector)
      const taken = new Set(
        [...entries.values()].flatMap((entry) => connectorToolNames(entry.connector)),
      )
      const clash = connectorToolNames(connector).find((name) => taken.has(name))
      if (clash !== undefined) {
        throw new Error(
          `bot-core: connector "${connector.id}" makes tool "${clash}", which another connector has`,
        )
      }
      const entry = { connector, tools }
      entries.set(connector.id, entry)
      publish()
      return () => {
        if (entries.get(connector.id) !== entry) return
        entries.delete(connector.id)
        publish()
      }
    },
    list: () => [...entries.values()].map((entry) => entry.connector),
    get: (connectorId) => entries.get(connectorId)?.connector,
    tools: all,
    tool: (connectorId, tool) =>
      entries.get(connectorId)?.tools.find((entry) => entry.tool.name === tool),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
