import type {
  BotConnectorEnvironment,
  BotEnvironmentProcess,
  McpServerTransport,
  SecretBytes,
} from "@1outres/dsh-bot-core"
import {
  createStdioTransport,
  type McpCallResult,
  type McpClientDeps,
  type McpContent,
  type McpServerInfo,
  type McpSession,
  type McpTool,
  openMcpSession,
} from "@1outres/dsh-bot-core/mcp"

export const MAX_SERVER_LINE_BYTES = 48 << 20

export const START_TIMEOUT_MS = 60_000

export const LIST_TIMEOUT_MS = 30_000

export const SETUP_TIMEOUT_MS = 15 * 60_000

export const SETUP_STDERR_TAIL_BYTES = 4 * 1024

export const STDERR_TAIL_BYTES = 64 * 1024

export const STDIO_OUTPUT_BYTES = 64 * 1024

export type StdioTransport = Extract<McpServerTransport, { kind: "stdio" }>

export type SecretValues = Readonly<Record<string, SecretBytes>>

export type SecretRedactor = (text: string) => Promise<string>

const REDACTED = "[redacted]"

const decoder = new TextDecoder()

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function stderrTail(text: string, max = STDERR_TAIL_BYTES): string {
  const trimmed = text.trim()
  return trimmed.length <= max ? trimmed : trimmed.slice(-max)
}

function redactorOf(secrets: readonly SecretBytes[]): SecretRedactor {
  return async (text) => {
    let out = text
    for (const secret of secrets) {
      if (secret.spent) continue
      out = await secret.copy().use((bytes) => {
        const value = decoder.decode(bytes)
        return value === "" ? out : out.replaceAll(value, REDACTED)
      })
    }
    return out
  }
}

async function redactFailure(error: unknown, redact: SecretRedactor): Promise<unknown> {
  if (!(error instanceof Error)) return error
  error.message = await redact(error.message)
  if (error.stack !== undefined) error.stack = await redact(error.stack)
  return error
}

async function redactValue(value: unknown, redact: SecretRedactor): Promise<unknown> {
  if (typeof value === "string") return redact(value)
  if (Array.isArray(value)) return Promise.all(value.map((entry) => redactValue(entry, redact)))
  if (value !== null && typeof value === "object") {
    const entries = await Promise.all(
      Object.entries(value).map(
        async ([key, entry]) => [key, await redactValue(entry, redact)] as const,
      ),
    )
    return Object.fromEntries(entries)
  }
  return value
}

async function redactContent(content: McpContent, redact: SecretRedactor): Promise<McpContent> {
  switch (content.type) {
    case "text":
      return { ...content, text: await redact(content.text) }
    case "resource_link":
      return {
        ...content,
        uri: await redact(content.uri),
        name: await redact(content.name),
        ...(content.description === undefined
          ? {}
          : { description: await redact(content.description) }),
      }
    case "resource":
      return content.resource.kind === "text"
        ? {
            ...content,
            resource: { ...content.resource, text: await redact(content.resource.text) },
          }
        : content
    default:
      return content
  }
}

async function redactMcpResult(
  result: McpCallResult,
  redact: SecretRedactor,
): Promise<McpCallResult> {
  return {
    ...result,
    content: await Promise.all(result.content.map((block) => redactContent(block, redact))),
    ...(result.structuredContent === undefined
      ? {}
      : { structuredContent: await redactValue(result.structuredContent, redact) }),
  }
}

export function stdioArgv(transport: StdioTransport): readonly string[] {
  return [transport.command, ...transport.args]
}

async function spawnWithAccount(
  environment: BotConnectorEnvironment,
  transport: StdioTransport,
  values: SecretValues,
  signal: AbortSignal,
): Promise<BotEnvironmentProcess> {
  const env: Record<string, string> = { ...transport.env }
  const names = transport.accountEnv
  const secrets = names.map((name) => {
    const value = values[name]
    if (value === undefined) throw new Error(`the account has no value for "${name}"`)
    return value
  })
  let index = 0
  const step = async (): Promise<BotEnvironmentProcess> => {
    const name = names[index]
    const secret = secrets[index]
    if (name === undefined || secret === undefined) {
      try {
        return await environment.spawn({
          argv: stdioArgv(transport),
          ...(transport.cwd === undefined ? {} : { cwd: transport.cwd }),
          env,
          signal,
        })
      } finally {
        for (const key of names) delete env[key]
      }
    }
    index += 1
    return secret.use(async (bytes) => {
      env[name] = decoder.decode(bytes)
      return step()
    })
  }
  return step()
}

export interface McpStdioServer {
  readonly server: McpServerInfo
  listTools(signal: AbortSignal): Promise<readonly McpTool[]>
  callTool(
    name: string,
    args: object,
    options: { readonly signal: AbortSignal; readonly timeoutMs: number },
  ): Promise<McpCallResult>
  onToolsChanged(listener: () => void): () => void
  readonly ended: Promise<unknown>
  close(): Promise<void>
}

function statusOf(result: { exitCode: number | null; signal: string | null }): string {
  return result.signal === null ? `exit ${result.exitCode}` : `signal ${result.signal}`
}

export async function runSetup(
  environment: BotConnectorEnvironment,
  name: string,
  setup: string,
  signal: AbortSignal,
): Promise<void> {
  const result = await environment.exec({
    argv: ["bash", "-lc", setup],
    timeoutMs: SETUP_TIMEOUT_MS,
    maxOutputBytes: STDIO_OUTPUT_BYTES,
    signal,
  })
  if (result.timedOut || result.exitCode === null || result.exitCode !== 0) {
    const status = result.timedOut ? "timed out" : statusOf(result)
    const tail = stderrTail(result.stderr, SETUP_STDERR_TAIL_BYTES)
    throw new Error(`the setup of ${name} failed (${status})${tail === "" ? "" : `: ${tail}`}`)
  }
}

export async function startStdioServer(
  environment: BotConnectorEnvironment,
  transport: StdioTransport,
  name: string,
  values: SecretValues,
  signal: AbortSignal,
  deps: McpClientDeps,
): Promise<McpStdioServer> {
  const redactions = transport.accountEnv.map((key) => {
    const value = values[key]
    if (value === undefined) throw new Error(`the account has no value for "${key}"`)
    return value.copy()
  })
  const redact = redactorOf(redactions)
  const wipe = () => {
    for (const secret of redactions) secret.wipe()
  }
  let process: BotEnvironmentProcess
  try {
    process = await spawnWithAccount(environment, transport, values, signal)
  } catch (error) {
    wipe()
    throw error
  }
  const sender = createStdioTransport(process, { maxLineBytes: MAX_SERVER_LINE_BYTES })
  let session: McpSession
  try {
    session = await openMcpSession({
      transport: sender,
      deadline: deps.deadline,
      clientInfo: { name: "dsh-bot-connector-mcp", version: "1" },
      timeouts: { start: START_TIMEOUT_MS, list: LIST_TIMEOUT_MS },
      signal,
    })
  } catch (error) {
    process.terminate()
    const tail = stderrTail(await redact(process.stderr()))
    const reason = await redact(messageOf(error))
    wipe()
    throw new Error(`${name} did not start: ${reason}${tail === "" ? "" : ` (${tail})`}`)
  }
  const redacting = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      throw await redactFailure(error, redact)
    }
  }
  let closed = false
  return {
    server: session.server,
    listTools: (listSignal) => redacting(() => session.listTools(listSignal)),
    callTool: (nameOfTool, args, options) =>
      redacting(async () =>
        redactMcpResult(await session.callTool(nameOfTool, args, options), redact),
      ),
    onToolsChanged: (listener) => session.onToolsChanged(listener),
    ended: Promise.race([process.done, session.closed]),
    async close() {
      if (closed) return
      closed = true
      process.terminate()
      wipe()
    },
  }
}
