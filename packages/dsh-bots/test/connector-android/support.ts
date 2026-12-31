import { VAULT_KIT } from "@loutres/dsh-bot-core"
import type {
  BotEnvironment,
  BotEnvironmentCommand,
  BotEnvironmentCommandResult,
  BotEnvironmentProcess,
} from "@loutres/dsh-bot-core/capabilities"
import type {
  ConnectorContext,
  ConnectorJson,
  ConnectorRun,
  ConnectorSettingValues,
  ImageInput,
} from "@loutres/dsh-connectors/contract"
import {
  type AgentMethod,
  createAgentDevice,
  type DeviceSession,
  type DeviceTool,
} from "../../src/android-device"
import { androidTools } from "../../src/connector-android/host/tools"
import { ANDROID_HANDOFF } from "../../src/connector-android/host/wording"
import { HumanControl } from "../../src/handoff"
import { FrameMemory } from "../../src/vm-agent"

export { VAULT_KIT }

export const WORKSPACE = "/home/bot/workspace"
export const RUNNING = { state: "running", started: false }
export const HERE = { foreground: { package: "com.x", activity: ".Main" } }

export interface AgentCall {
  readonly method: string
  readonly params: unknown
}

type Answer = (params: never) => unknown

export function fakeAgent(answers: Partial<Record<AgentMethod, Answer | Error>>) {
  const calls: AgentCall[] = []
  const known: Partial<Record<string, Answer | Error>> = { start: () => RUNNING, ...answers }
  const device = createAgentDevice(
    {
      async call(method, params) {
        calls.push({ method, params })
        const found = known[method]
        if (found === undefined) throw new Error(`unexpected agent call ${method}`)
        if (found instanceof Error) throw found
        return (found as (p: unknown) => unknown)(params)
      },
    },
    "android",
  )
  return { device, calls, sent: () => calls.filter((call) => call.method !== "start") }
}

export const androidControl = () => new HumanControl(() => 0, ANDROID_HANDOFF)

export function session(device: DeviceSession["device"]): DeviceSession {
  return {
    device,
    person: {
      async interrupt() {},
      async start() {},
      async input() {},
      text: { enter: async () => [] },
    },
    frames: new FrameMemory("android_screenshot"),
    screen: {
      watch() {
        throw new Error("nobody watches in this test")
      },
      nudge() {},
    },
  }
}

export function contextOf(
  environment: BotEnvironment,
  settings: ConnectorSettingValues = { accept_sdk_license: true },
): ConnectorContext {
  return {
    target: { kind: "bot", id: "b1", title: "Bot" },
    entry: {
      id: "entry-1",
      source: "catalog",
      connector: "android",
      scope: { kind: "target", target: { kind: "bot", id: "b1" } },
    },
    settings,
    signal: new AbortController().signal,
    capability(key: string) {
      if (key === "bot.environment") return environment
      throw new Error(`the test has no "${key}" capability`)
    },
  } as unknown as ConnectorContext
}

export function runOf(
  attachment: DeviceSession,
  options: {
    readonly admit?: { readonly width: number; readonly height: number } | string
    readonly caller?: boolean
    readonly signal?: AbortSignal
  } = {},
): ConnectorRun<unknown, DeviceSession> & { readonly admitted: ImageInput[] } {
  const admitted: ImageInput[] = []
  const admit = options.admit ?? { width: 1080, height: 2400 }
  return {
    ...contextOf(recordingEnvironment(() => ({})).environment),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    admitted,
    trigger: { kind: "call" },
    attachment,
    ...(options.caller === false
      ? {}
      : {
          caller: {
            sessionId: "s1",
            async admitImage(input: ImageInput) {
              admitted.push(input)
              if (typeof admit === "string") return { ok: false as const, reason: admit }
              return { ok: true as const, image: { id: "img1", ...admit, source: admit } }
            },
          },
        }),
  } as unknown as ConnectorRun<unknown, DeviceSession> & { readonly admitted: ImageInput[] }
}

export function toolNamed(
  name: string,
  bootDeadline = () => new AbortController().signal,
  control = androidControl(),
  deadline = () => new AbortController().signal,
) {
  const tool = androidTools({ bootDeadline, control, deadline, now: () => 0 }).find(
    (entry) => entry.name === name,
  )
  if (tool === undefined) throw new Error(`no tool ${name}`)
  return tool
}

export async function execute(
  tool: DeviceTool,
  args: ConnectorJson,
  run: ConnectorRun<unknown, DeviceSession>,
) {
  return tool.execute(args as never, run)
}

export function recordingEnvironment(
  answer: (
    command: BotEnvironmentCommand,
  ) => Partial<BotEnvironmentCommandResult> & { stdoutText?: string },
  spawn: () => BotEnvironmentProcess = () => {
    throw new Error("spawn is answered by the test")
  },
) {
  const commands: BotEnvironmentCommand[] = []
  const files = new Map<string, string>()
  const environment: BotEnvironment = {
    workspace: WORKSPACE,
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
      return spawn()
    },
    async readFile() {
      throw new Error("not read")
    },
    async writeFile(path, data) {
      files.set(path, new TextDecoder().decode(data))
    },
  }
  return { environment, commands, files }
}

export function answeringProcess(line: string): BotEnvironmentProcess {
  let stop = () => {}
  const stopped = new Promise<void>((resolve) => {
    stop = resolve
  })
  return {
    stdin: { async write() {}, async end() {} },
    stdout: {
      async *[Symbol.asyncIterator]() {
        yield new TextEncoder().encode(`${line}\n`)
        await stopped
      },
    },
    stderr: () => "",
    done: stopped.then(() => ({ exitCode: 0, signal: null })),
    terminate: () => stop(),
  }
}
