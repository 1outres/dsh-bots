import { VAULT_KIT } from "@loutres/dsh-bot-core"
import type {
  BotEnvironment,
  BotEnvironmentCommand,
  BotEnvironmentCommandResult,
  BotVaultAccess,
} from "@loutres/dsh-bot-core/capabilities"
import type {
  ConnectorContext,
  ConnectorJson,
  ConnectorRun,
  ConnectorSettingValues,
  ImageInput,
} from "@loutres/dsh-connectors/contract"
import type { DesktopAgent } from "../../src/connector-desktop/host/agent/client"
import type {
  AgentMethod,
  AgentParams,
  SecretAgentMethod,
  SecretAgentParams,
} from "../../src/connector-desktop/host/agent/protocol"
import { RESULTS } from "../../src/connector-desktop/host/agent/protocol"
import { DesktopControl } from "../../src/connector-desktop/host/control"
import type { DesktopSession } from "../../src/connector-desktop/host/session"
import { desktopTools } from "../../src/connector-desktop/host/tools"
import type { DesktopToolDefinition } from "../../src/connector-desktop/host/tools/define"
import { DESKTOP_SCREENSHOT_TOOL } from "../../src/connector-desktop/shared/connector"
import { FrameMemory } from "../../src/vm-agent"

export { VAULT_KIT }

export interface AgentCall {
  readonly method: AgentMethod | SecretAgentMethod
  readonly params: unknown
}

type Answer = (params: never) => unknown

export function fakeAgent(
  answers: Partial<Record<AgentMethod | SecretAgentMethod, Answer | Error>>,
) {
  const calls: AgentCall[] = []
  const secrets: Uint8Array[] = []
  const answer = (method: AgentMethod | SecretAgentMethod, params: unknown) => {
    calls.push({ method, params })
    const found = answers[method]
    if (found === undefined) throw new Error(`unexpected agent call ${method}`)
    if (found instanceof Error) throw found
    return RESULTS[method]((found as (p: unknown) => unknown)(params), method) as never
  }
  const agent: DesktopAgent = {
    async call<M extends AgentMethod>(method: M, params: AgentParams[M]) {
      return answer(method, params)
    },
    async callSecret<M extends SecretAgentMethod>(
      method: M,
      params: SecretAgentParams[M],
      secret: Parameters<DesktopAgent["callSecret"]>[2],
    ) {
      await secret.use((bytes) => {
        secrets.push(bytes.slice())
      })
      return answer(method, params)
    },
  }
  return { agent, calls, secrets }
}

export function session(agent: DesktopAgent): DesktopSession {
  return { agent, frames: new FrameMemory(DESKTOP_SCREENSHOT_TOOL) }
}

export interface AdmitResult {
  readonly width: number
  readonly height: number
}

export function contextOf(
  environment: BotEnvironment,
  settings: ConnectorSettingValues = {},
  vault?: BotVaultAccess,
): ConnectorContext {
  return {
    target: { kind: "bot", id: "b1", title: "Bot" },
    entry: {
      id: "entry-1",
      source: "catalog",
      connector: "desktop",
      scope: { kind: "target", target: { kind: "bot", id: "b1" } },
    },
    settings,
    signal: new AbortController().signal,
    capability(key: string) {
      if (key === "bot.environment") return environment
      if (key === "bot.vault" && vault !== undefined) return vault
      throw new Error(`the test has no "${key}" capability`)
    },
  } as unknown as ConnectorContext
}

export function runOf(
  attachment: DesktopSession,
  options: {
    readonly admit?: AdmitResult | string
    readonly caller?: boolean
    readonly botId?: string
    readonly vault?: BotVaultAccess
  } = {},
): ConnectorRun<unknown, DesktopSession> & { readonly admitted: ImageInput[] } {
  const admitted: ImageInput[] = []
  const admit = options.admit ?? { width: 1280, height: 1024 }
  const environment = unusedEnvironment()
  const botId = options.botId ?? "b1"
  return {
    admitted,
    target: { kind: "bot", id: botId, title: "Bot" },
    entry: {
      id: "entry-1",
      source: "catalog",
      connector: "desktop",
      scope: { kind: "target", target: { kind: "bot", id: botId } },
    },
    settings: { resolution: "1280x1024" },
    signal: new AbortController().signal,
    trigger: { kind: "call" },
    attachment,
    capability(key: string) {
      if (key === "bot.environment") return environment
      if (key === "bot.vault" && options.vault !== undefined) return options.vault
      throw new Error(`the test has no "${key}" capability`)
    },
    ...(options.caller === false
      ? {}
      : {
          caller: {
            sessionId: "s1",
            async admitImage(input: ImageInput) {
              admitted.push(input)
              if (typeof admit === "string") return { ok: false as const, reason: admit }
              return {
                ok: true as const,
                image: {
                  id: "img1",
                  width: admit.width,
                  height: admit.height,
                  source: { width: 1280, height: 1024 },
                },
              }
            },
          },
        }),
  } as unknown as ConnectorRun<unknown, DesktopSession> & { readonly admitted: ImageInput[] }
}

export function unusedEnvironment(): BotEnvironment {
  const fail = async () => {
    throw new Error("the environment is not used here")
  }
  return {
    workspace: "/home/bot/workspace",
    exec: fail,
    spawn: fail,
    readFile: fail,
    writeFile: fail,
  }
}

export function toolsWith(control = new DesktopControl(() => 0)) {
  const list = desktopTools({
    control,
    deadline: (ms) => AbortSignal.timeout(ms),
    now: () => 0,
  })
  const byName = (name: string): DesktopToolDefinition => {
    const tool = list.find((entry) => entry.name === name)
    if (tool === undefined) throw new Error(`no tool ${name}`)
    return tool
  }
  return { list, byName, control }
}

export async function execute(
  tool: DesktopToolDefinition,
  args: ConnectorJson,
  run: ConnectorRun<unknown, DesktopSession>,
) {
  return tool.execute(args as never, run)
}

export const WHERE = { active_window: null, focus: null }

export function recordingEnvironment(
  answer: (
    command: BotEnvironmentCommand,
  ) => Partial<BotEnvironmentCommandResult> & { stdoutText?: string },
) {
  const commands: BotEnvironmentCommand[] = []
  const files = new Map<string, Uint8Array>()
  const environment: BotEnvironment = {
    workspace: "/home/bot/workspace",
    async exec(command) {
      commands.push(command)
      const { stdoutText, ...rest } = answer(command)
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: new TextEncoder().encode(stdoutText ?? ""),
        stdoutTruncated: false,
        stderr: "",
        ...rest,
      }
    },
    async spawn() {
      throw new Error("spawn is answered by the test")
    },
    async readFile() {
      throw new Error("not read")
    },
    async writeFile(path, data) {
      files.set(path, data)
    },
  }
  return { environment, commands, files }
}
