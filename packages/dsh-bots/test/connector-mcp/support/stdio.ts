import type {
  BotConnectorBotContext,
  BotConnectorEnvironment,
  BotEnvironmentCommand,
  BotEnvironmentCommandResult,
  BotEnvironmentProcess,
  BotEnvironmentSpawn,
} from "@loutres/dsh-bot-core"
import { SecretBytes } from "@loutres/dsh-bot-core"
import type { McpTool } from "@loutres/dsh-bot-core/mcp"

export const ECHO: McpTool = {
  name: "echo",
  description: "Say the same words back",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  annotations: { readOnlyHint: true },
}

export const TOOLS = [ECHO]

export function fakeProcess(answer: (message: Record<string, unknown>) => unknown) {
  const written: Record<string, unknown>[] = []
  const queue: Uint8Array[] = []
  let wake: (() => void) | undefined
  let ended = false
  const stderrLines: string[] = []
  let finish: (value: { exitCode: number | null; signal: string | null }) => void = () => {}
  const done = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    finish = resolve
  })
  const push = (text: string) => {
    queue.push(new TextEncoder().encode(text))
    wake?.()
  }
  const end = () => {
    if (ended) return
    ended = true
    wake?.()
    finish({ exitCode: 0, signal: null })
  }
  const process: BotEnvironmentProcess = {
    stdin: {
      async write(data) {
        for (const line of new TextDecoder().decode(data).split("\n").filter(Boolean)) {
          const message = JSON.parse(line) as Record<string, unknown>
          written.push(message)
          if (message.id === undefined || message.method === undefined) continue
          const result = answer(message)
          push(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...(result as object) })}\n`)
        }
      },
      async end() {
        end()
      },
    },
    stdout: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const chunk = queue.shift()
          if (chunk !== undefined) {
            yield chunk
            continue
          }
          if (ended) return
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
    },
    stderr: () => stderrLines.join("\n"),
    done,
    terminate: end,
  }
  return {
    process,
    written,
    push,
    end,
    get ended() {
      return ended
    },
    read: (method: string) => written.filter((message) => message.method === method),
    stderr(text: string) {
      stderrLines.push(text)
    },
  }
}

export interface McpAnswerOptions {
  readonly tools?: readonly unknown[]
  readonly call?: (name: string, args: unknown) => unknown
  readonly initializeError?: string
  readonly listError?: string
  readonly callError?: string
  readonly stderr?: string
}

export function mcpAnswers(options: McpAnswerOptions) {
  return (message: Record<string, unknown>) => {
    switch (message.method) {
      case "initialize":
        if (options.initializeError !== undefined) {
          return { error: { code: -32000, message: options.initializeError } }
        }
        return {
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "fake-mcp", version: "1" },
          },
        }
      case "tools/list":
        if (options.listError !== undefined) {
          return { error: { code: -32000, message: options.listError } }
        }
        return { result: { tools: options.tools ?? TOOLS } }
      case "tools/call": {
        if (options.callError !== undefined) {
          return { error: { code: -32000, message: options.callError } }
        }
        const params = message.params as { name: string; arguments: unknown }
        return {
          result: options.call?.(params.name, params.arguments) ?? {
            content: [{ type: "text", text: `ran ${params.name}` }],
          },
        }
      }
      default:
        return { error: { code: -32601, message: "no" } }
    }
  }
}

export interface FakeStdioEnvironment {
  readonly environment: BotConnectorEnvironment
  readonly commands: BotEnvironmentCommand[]
  readonly spawned: BotEnvironmentSpawn[]
  readonly processes: ReturnType<typeof fakeProcess>[]
}

export function fakeEnvironment(
  options: McpAnswerOptions & {
    readonly setupStderr?: string
    readonly setupExitCode?: number
  } = {},
  answer: (command: BotEnvironmentCommand) => Partial<BotEnvironmentCommandResult> & {
    stdoutText?: string
  } = () => ({}),
): FakeStdioEnvironment {
  const commands: BotEnvironmentCommand[] = []
  const spawned: BotEnvironmentSpawn[] = []
  const processes: ReturnType<typeof fakeProcess>[] = []
  const files = new Map<string, Uint8Array>()
  const environment: BotConnectorEnvironment = {
    workspace: "/home/bot/workspace",
    async exec(command) {
      commands.push(command)
      const { stdoutText, ...rest } = answer(command)
      const setup = command.argv[0] === "bash"
      return {
        exitCode: setup ? (options.setupExitCode ?? 0) : 0,
        signal: null,
        timedOut: false,
        stdout: new TextEncoder().encode(stdoutText ?? ""),
        stdoutTruncated: false,
        stderr: setup ? (options.setupStderr ?? "") : "",
        ...rest,
      }
    },
    async spawn(spec) {
      spawned.push({ ...spec, ...(spec.env === undefined ? {} : { env: { ...spec.env } }) })
      const process = fakeProcess(mcpAnswers(options))
      if (options.stderr !== undefined) process.stderr(options.stderr)
      processes.push(process)
      return process.process
    },
    async readFile() {
      throw new Error("not read")
    },
    async writeFile(path, data) {
      files.set(path, data)
    },
  }
  return { environment, commands, spawned, processes }
}

export const context = (
  environment: BotConnectorEnvironment,
  signal = new AbortController().signal,
): BotConnectorBotContext => ({
  subject: { kind: "bot", id: "b1", name: "Bot" },
  settings: {},
  files: environment,
  environment,
  signal,
})

export const settle = async (rounds = 5) => {
  for (let index = 0; index < rounds; index++) await new Promise((resolve) => setImmediate(resolve))
}

export function secretsOf(values: Readonly<Record<string, string>>): Record<string, SecretBytes> {
  const encoder = new TextEncoder()
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, SecretBytes.from(encoder.encode(value))]),
  )
}
