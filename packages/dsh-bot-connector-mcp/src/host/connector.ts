import type {
  BotConnectionOpener,
  BotConnectorBotRun,
  BotConnectorJsonArgs,
  BotConnectorRun,
  BotConnectorSchemaTool,
  BotOnlyConnector,
  ConnectorConnectionListing,
  ConnectorPreview,
  McpPinnedTool,
  McpServerDefinition,
  McpUsableTool,
  SharedConnector,
} from "@1outres/dsh-bot-core"
import { mcpProviderIdOf, mcpToolUsable } from "@1outres/dsh-bot-core"
import { type McpCallResult, toolSchema } from "@1outres/dsh-bot-core/mcp"
import { type McpAttachmentDeps, type McpStdioAttachment, mcpStdioAttachment } from "./attachment"
import { createMcpPreparation } from "./preparation"
import { type McpHttpAccess, type McpSecretAccess, mcpSecretAccessOf } from "./provider"
import { mcpResult } from "./results"
import type { McpSessions } from "./sessions"
import type { SecretValues } from "./stdio"
import { CHANGED_TOOLS_TEXT, RESTARTED_TEXT } from "./texts"

export function previewOf(pinned: McpPinnedTool, args: BotConnectorJsonArgs): ConnectorPreview {
  const fields: ConnectorPreview["fields"][number][] = []
  const account = args.account
  if (typeof account === "string") fields.push({ label: "Account", value: account })
  for (const [key, value] of Object.entries(args)) {
    if (key === "account") continue
    fields.push({
      label: key,
      value: typeof value === "string" ? value : JSON.stringify(value),
    })
  }
  return { title: pinned.mcpName, fields }
}

export function mcpServerText(definition: McpServerDefinition): string {
  return definition.transport.kind === "http"
    ? `MCP server ${definition.transport.url}`
    : `MCP server ${definition.transport.command}`
}

interface ToolOutcome {
  readonly result: McpCallResult
  readonly restarted?: boolean
}

type ToolCaller<R> = (
  pinned: McpUsableTool,
  args: BotConnectorJsonArgs,
  run: R,
) => Promise<ToolOutcome>

function withRestartNote(
  converted: Awaited<ReturnType<typeof mcpResult>>,
  restarted: boolean,
): Awaited<ReturnType<typeof mcpResult>> {
  if (!restarted) return converted
  return {
    ...converted,
    text: converted.text === undefined ? RESTARTED_TEXT : `${RESTARTED_TEXT}\n\n${converted.text}`,
  }
}

function toolOf<R extends BotConnectorRun<unknown>>(
  definition: McpServerDefinition,
  pinned: McpUsableTool,
  call: ToolCaller<R>,
): BotConnectorSchemaTool<R> {
  const { name, permission } = pinned
  return {
    name,
    description: pinned.description,
    permission,
    readOnly: pinned.annotations?.readOnlyHint === true,
    inputSchema: toolSchema(pinned.inputSchema, name),
    preview: (args) => previewOf(pinned, args),
    async execute(args, run) {
      if (definition.state === "changed") throw new Error(CHANGED_TOOLS_TEXT)
      const outcome = await call(pinned, args, run)
      return withRestartNote(await mcpResult(outcome.result, run), outcome.restarted === true)
    },
  }
}

export function mcpConnector(
  definition: McpServerDefinition,
  sessions: McpSessions,
  scopes: readonly string[],
): SharedConnector<McpHttpAccess> {
  if (definition.transport.kind !== "http") {
    throw new Error("only an HTTP MCP server can be registered on the Host")
  }
  if (definition.auth.kind === "oauth" && scopes.length === 0) {
    throw new Error("this MCP server has no OAuth scopes yet")
  }
  return {
    id: definition.id,
    name: definition.name,
    description: { en: mcpServerText(definition) },
    subjects: ["bot", "workspace"],
    sessions: definition.sessions,
    ...(definition.auth.kind === "header"
      ? { connections: { kind: "credential" as const, provider: mcpProviderIdOf(definition.id) } }
      : {}),
    ...(definition.auth.kind === "oauth"
      ? {
          connections: {
            kind: "oauth" as const,
            provider: mcpProviderIdOf(definition.id),
            scopes: [...scopes],
          },
        }
      : {}),
    tools: definition.tools.filter(mcpToolUsable).map((pinned) =>
      toolOf<BotConnectorRun<McpHttpAccess>>(definition, pinned, (target, args, run) =>
        sessions
          .call(
            {
              subject: run.subject,
              ...(run.connection === undefined ? {} : { connectionId: run.connection.info.id }),
              signal: run.signal,
            },
            target.mcpName,
            args,
          )
          .then((result) => ({ result })),
      ),
    ),
  }
}

export interface McpStdioConnectorDeps extends McpAttachmentDeps {
  readonly openConnection: BotConnectionOpener
  readonly connections: (
    botId: string,
    connectorId: string,
  ) => readonly ConnectorConnectionListing[]
}

export function mcpStdioConnector(
  definition: McpServerDefinition,
  deps: McpStdioConnectorDeps,
): BotOnlyConnector<McpStdioAttachment, McpSecretAccess> {
  if (definition.transport.kind !== "stdio") {
    throw new Error("only a stdio MCP server can run in a bot")
  }
  return {
    id: definition.id,
    name: definition.name,
    description: { en: mcpServerText(definition) },
    subjects: ["bot"],
    sessions: definition.sessions,
    ...(definition.transport.accountEnv.length === 0
      ? {}
      : { connections: { kind: "secret" as const, provider: mcpProviderIdOf(definition.id) } }),
    preparation: createMcpPreparation({ ...deps, definition }),
    attachment: mcpStdioAttachment(deps),
    tools: definition.tools.filter(mcpToolUsable).map((pinned) =>
      toolOf<BotConnectorBotRun<McpStdioAttachment, McpSecretAccess>>(
        definition,
        pinned,
        async (target, args, run) => {
          const values = secretValuesOf(run)
          const outcome = await run.attachment.call({
            ...(run.connection === undefined ? {} : { connectionId: run.connection.info.id }),
            values,
            signal: run.signal,
            mcpName: target.mcpName,
            args,
          })
          return { result: outcome.result, restarted: outcome.restarted }
        },
      ),
    ),
  }
}

function secretValuesOf(
  run: BotConnectorBotRun<McpStdioAttachment, McpSecretAccess>,
): SecretValues {
  return run.connection === undefined ? {} : mcpSecretAccessOf(run.connection.access).values
}
