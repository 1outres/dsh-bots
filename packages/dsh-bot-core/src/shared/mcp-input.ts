import {
  MCP_CONTROL_CHARACTER,
  MCP_ENV_NAME,
  MCP_ENV_NAME_MAX,
  MCP_HEADER_NAME,
  MCP_OAUTH_SCOPE_MAX,
  MCP_OAUTH_SCOPES_MAX,
  MCP_RESERVED_SERVER_IDS,
  MCP_SERVER_ID,
  MCP_SERVER_NAME_MAX,
  MCP_SERVER_URL_MAX,
  MCP_STDIO_ACCOUNT_ENV_MAX,
  MCP_STDIO_ARG_MAX,
  MCP_STDIO_ARGS_LENGTH_MAX,
  MCP_STDIO_ARGS_MAX,
  MCP_STDIO_COMMAND_MAX,
  MCP_STDIO_CWD_MAX,
  MCP_STDIO_ENV_MAX,
  MCP_STDIO_ENV_VALUE_MAX,
  MCP_STDIO_SETUP_MAX,
  type McpServerAuth,
  type McpServerTransport,
  type McpStdioTransport,
} from "./mcp-servers"

export const MCP_STDIO_FIELDS = ["command", "args", "cwd", "env", "accountEnv", "setup"] as const

export type McpStdioField = (typeof MCP_STDIO_FIELDS)[number]

export type McpInputIssue =
  | { readonly kind: "id-empty" }
  | { readonly kind: "id-format" }
  | { readonly kind: "id-reserved" }
  | { readonly kind: "name-empty" }
  | { readonly kind: "name-long" }
  | { readonly kind: "name-line" }
  | { readonly kind: "url-empty" }
  | { readonly kind: "url-long" }
  | { readonly kind: "url-invalid" }
  | { readonly kind: "url-credentials" }
  | { readonly kind: "url-fragment" }
  | { readonly kind: "header-name-empty" }
  | { readonly kind: "header-name-invalid" }
  | { readonly kind: "header-name-reserved" }
  | { readonly kind: "command-empty" }
  | { readonly kind: "command-long" }
  | { readonly kind: "command-line" }
  | { readonly kind: "args-many" }
  | { readonly kind: "arg-long" }
  | { readonly kind: "args-long" }
  | { readonly kind: "args-nul" }
  | { readonly kind: "cwd-empty" }
  | { readonly kind: "cwd-long" }
  | { readonly kind: "cwd-line" }
  | { readonly kind: "env-name"; readonly name: string }
  | { readonly kind: "env-many" }
  | { readonly kind: "env-value-long"; readonly name: string }
  | { readonly kind: "env-nul"; readonly name: string }
  | { readonly kind: "account-env-name"; readonly name: string }
  | { readonly kind: "account-env-duplicate"; readonly name: string }
  | { readonly kind: "account-env-many" }
  | { readonly kind: "account-env-in-env"; readonly name: string }
  | { readonly kind: "setup-long" }
  | { readonly kind: "setup-nul" }
  | { readonly kind: "scopes-many" }
  | { readonly kind: "scope-format"; readonly name: string }
  | { readonly kind: "scope-long" }
  | { readonly kind: "scope-duplicate"; readonly name: string }

export type McpStdioIssues = Readonly<Partial<Record<McpStdioField, McpInputIssue>>>

const WEB_PROTOCOLS = ["https:", "http:"]

const NUL = "\u0000"

const SCOPE_BREAK = /[\s\p{Cc}]/u

const RESERVED_HEADERS = ["cookie", "host", "content-type"]

const validEnvName = (name: string): boolean =>
  name.length <= MCP_ENV_NAME_MAX && MCP_ENV_NAME.test(name)

export function mcpIdIssue(id: string): McpInputIssue | undefined {
  if (id === "") return { kind: "id-empty" }
  if (!MCP_SERVER_ID.test(id)) return { kind: "id-format" }
  if ((MCP_RESERVED_SERVER_IDS as readonly string[]).includes(id)) return { kind: "id-reserved" }
  return undefined
}

export function mcpNameIssue(name: string): McpInputIssue | undefined {
  if (name === "") return { kind: "name-empty" }
  if (name.length > MCP_SERVER_NAME_MAX) return { kind: "name-long" }
  if (MCP_CONTROL_CHARACTER.test(name)) return { kind: "name-line" }
  return undefined
}

export function mcpUrlIssue(text: string): McpInputIssue | undefined {
  if (text === "") return { kind: "url-empty" }
  if (text.length > MCP_SERVER_URL_MAX) return { kind: "url-long" }
  if (!URL.canParse(text)) return { kind: "url-invalid" }
  const url = new URL(text)
  if (!WEB_PROTOCOLS.includes(url.protocol)) return { kind: "url-invalid" }
  if (url.username !== "" || url.password !== "") return { kind: "url-credentials" }
  if (url.hash !== "") return { kind: "url-fragment" }
  return undefined
}

function commandIssue(command: string): McpInputIssue | undefined {
  if (command === "") return { kind: "command-empty" }
  if (command.length > MCP_STDIO_COMMAND_MAX) return { kind: "command-long" }
  if (MCP_CONTROL_CHARACTER.test(command)) return { kind: "command-line" }
  return undefined
}

function argsIssue(args: readonly string[]): McpInputIssue | undefined {
  if (args.some((arg) => arg.includes(NUL))) return { kind: "args-nul" }
  if (args.length > MCP_STDIO_ARGS_MAX) return { kind: "args-many" }
  if (args.some((arg) => arg.length > MCP_STDIO_ARG_MAX)) return { kind: "arg-long" }
  const length = args.reduce((total, arg) => total + arg.length, 0)
  if (length > MCP_STDIO_ARGS_LENGTH_MAX) return { kind: "args-long" }
  return undefined
}

function cwdIssue(cwd: string | undefined): McpInputIssue | undefined {
  if (cwd === undefined) return undefined
  if (cwd === "") return { kind: "cwd-empty" }
  if (cwd.length > MCP_STDIO_CWD_MAX) return { kind: "cwd-long" }
  if (MCP_CONTROL_CHARACTER.test(cwd)) return { kind: "cwd-line" }
  return undefined
}

function envIssue(env: Readonly<Record<string, string>>): McpInputIssue | undefined {
  const entries = Object.entries(env)
  for (const [name, value] of entries) {
    if (!validEnvName(name)) return { kind: "env-name", name }
    if (value.includes(NUL)) return { kind: "env-nul", name }
    if (value.length > MCP_STDIO_ENV_VALUE_MAX) return { kind: "env-value-long", name }
  }
  if (entries.length > MCP_STDIO_ENV_MAX) return { kind: "env-many" }
  return undefined
}

function accountEnvIssue(transport: McpStdioTransport): McpInputIssue | undefined {
  const seen = new Set<string>()
  for (const name of transport.accountEnv) {
    if (!validEnvName(name)) return { kind: "account-env-name", name }
    if (seen.has(name)) return { kind: "account-env-duplicate", name }
    seen.add(name)
    if (Object.hasOwn(transport.env, name)) return { kind: "account-env-in-env", name }
  }
  if (transport.accountEnv.length > MCP_STDIO_ACCOUNT_ENV_MAX) {
    return { kind: "account-env-many" }
  }
  return undefined
}

function setupIssue(setup: string | undefined): McpInputIssue | undefined {
  if (setup === undefined) return undefined
  if (setup.includes(NUL)) return { kind: "setup-nul" }
  if (setup.length > MCP_STDIO_SETUP_MAX) return { kind: "setup-long" }
  return undefined
}

export function mcpStdioIssues(transport: McpStdioTransport): McpStdioIssues {
  const found: Readonly<Record<McpStdioField, McpInputIssue | undefined>> = {
    command: commandIssue(transport.command),
    args: argsIssue(transport.args),
    cwd: cwdIssue(transport.cwd),
    env: envIssue(transport.env),
    accountEnv: accountEnvIssue(transport),
    setup: setupIssue(transport.setup),
  }
  return Object.fromEntries(
    MCP_STDIO_FIELDS.flatMap((field) => {
      const issue = found[field]
      return issue === undefined ? [] : [[field, issue]]
    }),
  )
}

export function mcpTransportIssue(transport: McpServerTransport): McpInputIssue | undefined {
  switch (transport.kind) {
    case "http":
      return mcpUrlIssue(transport.url)
    case "stdio": {
      const issues = mcpStdioIssues(transport)
      return MCP_STDIO_FIELDS.map((field) => issues[field]).find((issue) => issue !== undefined)
    }
  }
}

function scopesIssue(scopes: readonly string[]): McpInputIssue | undefined {
  const seen = new Set<string>()
  for (const name of scopes) {
    if (name === "" || SCOPE_BREAK.test(name)) return { kind: "scope-format", name }
    if (name.length > MCP_OAUTH_SCOPE_MAX) return { kind: "scope-long" }
    if (seen.has(name)) return { kind: "scope-duplicate", name }
    seen.add(name)
  }
  if (scopes.length > MCP_OAUTH_SCOPES_MAX) return { kind: "scopes-many" }
  return undefined
}

function headerNameIssue(name: string): McpInputIssue | undefined {
  if (name === "") return { kind: "header-name-empty" }
  if (!MCP_HEADER_NAME.test(name)) return { kind: "header-name-invalid" }
  if (RESERVED_HEADERS.includes(name.toLowerCase())) return { kind: "header-name-reserved" }
  return undefined
}

export function mcpAuthIssue(auth: McpServerAuth): McpInputIssue | undefined {
  switch (auth.kind) {
    case "none":
      return undefined
    case "header":
      return auth.header.kind === "bearer" ? undefined : headerNameIssue(auth.header.name)
    case "oauth":
      return scopesIssue(auth.scopes)
  }
}
