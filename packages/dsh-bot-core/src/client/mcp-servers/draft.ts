import type { ConnectorSessions } from "../../shared/connectors"
import {
  MCP_STDIO_FIELDS,
  type McpInputIssue,
  type McpStdioField,
  mcpAuthIssue,
  mcpIdIssue,
  mcpNameIssue,
  mcpStdioIssues,
  mcpUrlIssue,
} from "../../shared/mcp-input"
import type {
  McpServerAuth,
  McpServerChange,
  McpServerCreate,
  McpServerDefinition,
  McpServerTransport,
  McpStdioTransport,
} from "../../shared/mcp-servers"
import { sameMcpValue } from "../../shared/mcp-servers"

export { MCP_STDIO_FIELDS, type McpStdioField }

export const MCP_TRANSPORT_KINDS = ["http", "stdio"] as const

export type McpTransportKind = (typeof MCP_TRANSPORT_KINDS)[number]

export const MCP_AUTH_KINDS = ["none", "header", "oauth"] as const

export type McpAuthKind = (typeof MCP_AUTH_KINDS)[number]

export const MCP_HEADER_KINDS = ["bearer", "header"] as const

export type McpHeaderKind = (typeof MCP_HEADER_KINDS)[number]

export interface McpConnectionDraft {
  readonly transport: McpTransportKind
  readonly url: string
  readonly command: string
  readonly args: string
  readonly cwd: string
  readonly env: string
  readonly accountEnv: string
  readonly setup: string
  readonly auth: McpAuthKind
  readonly header: McpHeaderKind
  readonly headerName: string
  readonly scopes: string
}

export interface McpServerDraft extends McpConnectionDraft {
  readonly id: string
  readonly name: string
  readonly sessions: ConnectorSessions
}

export const EMPTY_SERVER_DRAFT: McpServerDraft = {
  id: "",
  name: "",
  sessions: "main",
  transport: "http",
  url: "",
  command: "",
  args: "",
  cwd: "",
  env: "",
  accountEnv: "",
  setup: "",
  auth: "none",
  header: "bearer",
  headerName: "",
  scopes: "",
}

export type McpDraftBlock =
  | McpInputIssue
  | { readonly kind: "id-taken" }
  | { readonly kind: "env-format" }
  | { readonly kind: "env-duplicate"; readonly name: string }

export type McpStdioProblems = Readonly<Partial<Record<McpStdioField, McpDraftBlock>>>

export type McpChangeEffect = "none" | "reopen" | "forget-accounts"

interface EnvLine {
  readonly name: string
  readonly value: string
}

const linesOf = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line.trim() !== "")

const argsOf = (text: string): readonly string[] => linesOf(text)

const accountEnvOf = (text: string): readonly string[] => linesOf(text).map((line) => line.trim())

const scopesOf = (text: string): readonly string[] => linesOf(text).map((line) => line.trim())

function envLineOf(line: string): EnvLine | undefined {
  const equals = line.indexOf("=")
  const name = line.slice(0, Math.max(equals, 0)).trim()
  if (equals < 0 || name === "") return undefined
  return { name, value: line.slice(equals + 1) }
}

const envLinesOf = (text: string): readonly (EnvLine | undefined)[] => linesOf(text).map(envLineOf)

function envFormBlock(draft: McpConnectionDraft): McpDraftBlock | undefined {
  const seen = new Set<string>()
  for (const line of envLinesOf(draft.env)) {
    if (line === undefined) return { kind: "env-format" }
    if (seen.has(line.name)) return { kind: "env-duplicate", name: line.name }
    seen.add(line.name)
  }
  return undefined
}

function stdioIssuesOf(draft: McpConnectionDraft): McpStdioProblems {
  const issues = mcpStdioIssues(stdioTransportOf(draft))
  const form = envFormBlock(draft)
  return form === undefined ? issues : { ...issues, env: form }
}

const MISSING_KINDS: readonly McpDraftBlock["kind"][] = ["command-empty"]

export function stdioProblemsOf(draft: McpConnectionDraft): McpStdioProblems {
  if (draft.transport !== "stdio") return {}
  return Object.fromEntries(
    Object.entries(stdioIssuesOf(draft)).filter(([, block]) => !MISSING_KINDS.includes(block.kind)),
  )
}

export function scopesBlock(text: string): McpDraftBlock | undefined {
  return mcpAuthIssue({ kind: "oauth", scopes: scopesOf(text) })
}

function transportBlock(draft: McpConnectionDraft): McpDraftBlock | undefined {
  switch (draft.transport) {
    case "http":
      return mcpUrlIssue(draft.url.trim())
    case "stdio": {
      const issues = stdioIssuesOf(draft)
      return MCP_STDIO_FIELDS.map((field) => issues[field]).find((block) => block !== undefined)
    }
  }
}

export function connectionDraftBlock(draft: McpConnectionDraft): McpDraftBlock | undefined {
  return transportBlock(draft) ?? mcpAuthIssue(authOf(draft))
}

function idBlock(id: string, taken: readonly string[]): McpDraftBlock | undefined {
  return mcpIdIssue(id) ?? (taken.includes(id) ? { kind: "id-taken" } : undefined)
}

export function serverDraftBlock(
  draft: McpServerDraft,
  taken: readonly string[],
): McpDraftBlock | undefined {
  return idBlock(draft.id, taken) ?? mcpNameIssue(draft.name.trim()) ?? connectionDraftBlock(draft)
}

function stdioTransportOf(draft: McpConnectionDraft): McpStdioTransport {
  const cwd = draft.cwd.trim()
  const env = envLinesOf(draft.env).filter((line) => line !== undefined)
  return {
    kind: "stdio",
    command: draft.command.trim(),
    args: argsOf(draft.args),
    ...(cwd === "" ? {} : { cwd }),
    env: Object.fromEntries(env.map((line) => [line.name, line.value])),
    accountEnv: accountEnvOf(draft.accountEnv),
    ...(draft.setup.trim() === "" ? {} : { setup: draft.setup }),
  }
}

export function transportOf(draft: McpConnectionDraft): McpServerTransport {
  switch (draft.transport) {
    case "http":
      return { kind: "http", url: draft.url.trim() }
    case "stdio":
      return stdioTransportOf(draft)
  }
}

export function authOf(draft: McpConnectionDraft): McpServerAuth {
  if (draft.transport === "stdio") return { kind: "none" }
  switch (draft.auth) {
    case "none":
      return { kind: "none" }
    case "header":
      return draft.header === "bearer"
        ? { kind: "header", header: { kind: "bearer" } }
        : { kind: "header", header: { kind: "header", name: draft.headerName.trim() } }
    case "oauth":
      return { kind: "oauth", scopes: scopesOf(draft.scopes) }
  }
}

export function createOf(draft: McpServerDraft): McpServerCreate {
  return {
    id: draft.id,
    name: draft.name.trim(),
    transport: transportOf(draft),
    auth: authOf(draft),
    sessions: draft.sessions,
  }
}

type TransportDraft = Pick<McpConnectionDraft, "transport" | "url" | McpStdioField>

const EMPTY_TRANSPORT_DRAFT: Omit<TransportDraft, "transport"> = {
  url: "",
  command: "",
  args: "",
  cwd: "",
  env: "",
  accountEnv: "",
  setup: "",
}

function transportDraftOf(transport: McpServerTransport): TransportDraft {
  switch (transport.kind) {
    case "http":
      return { ...EMPTY_TRANSPORT_DRAFT, transport: "http", url: transport.url }
    case "stdio":
      return {
        ...EMPTY_TRANSPORT_DRAFT,
        transport: "stdio",
        command: transport.command,
        args: transport.args.join("\n"),
        cwd: transport.cwd ?? "",
        env: Object.entries(transport.env)
          .map(([name, value]) => `${name}=${value}`)
          .join("\n"),
        accountEnv: transport.accountEnv.join("\n"),
        setup: transport.setup ?? "",
      }
  }
}

function authDraftOf(
  auth: McpServerAuth,
): Pick<McpConnectionDraft, "auth" | "header" | "headerName" | "scopes"> {
  switch (auth.kind) {
    case "none":
      return { auth: "none", header: "bearer", headerName: "", scopes: "" }
    case "header":
      return auth.header.kind === "bearer"
        ? { auth: "header", header: "bearer", headerName: "", scopes: "" }
        : { auth: "header", header: "header", headerName: auth.header.name, scopes: "" }
    case "oauth":
      return { auth: "oauth", header: "bearer", headerName: "", scopes: auth.scopes.join("\n") }
  }
}

export function connectionDraftOf(server: McpServerDefinition): McpConnectionDraft {
  return { ...transportDraftOf(server.transport), ...authDraftOf(server.auth) }
}

export function connectionChangeOf(
  server: McpServerDefinition,
  draft: McpConnectionDraft,
): McpServerChange {
  const transport = transportOf(draft)
  const auth = authOf(draft)
  return {
    ...(sameMcpValue(transport, server.transport) ? {} : { transport }),
    ...(sameMcpValue(auth, server.auth) ? {} : { auth }),
  }
}

export function connectionChangeEffect(
  server: McpServerDefinition,
  change: McpServerChange,
): McpChangeEffect {
  if (change.auth !== undefined && !sameMcpValue(change.auth, server.auth)) return "forget-accounts"
  if (change.transport !== undefined && !sameMcpValue(change.transport, server.transport)) {
    return "reopen"
  }
  return "none"
}
