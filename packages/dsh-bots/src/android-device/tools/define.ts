import type {
  ConnectorPreview,
  ConnectorRun,
  ConnectorTool,
  ParameterTool,
  ToolResult,
} from "@loutres/dsh-connectors/contract"
import {
  AgentCallError,
  AgentResponseError,
  AgentUnavailableError,
  ScreenshotRequiredError,
} from "../../vm-agent"
import type { InstallResult } from "../contract"
import { ensureRunning } from "../running"
import type { DeviceSession } from "../session"
import { type DeviceWording, screenshotTool, toolName } from "../wording"

export type Parameters = NonNullable<ConnectorTool["parameters"]>
export type DeviceRun = ConnectorRun<unknown, DeviceSession>
export type DeviceTool = ConnectorTool<unknown, DeviceSession>
type FirstArgument<F> = F extends (first: infer A, ...rest: never[]) => unknown ? A : never
export type ArgsOf<S extends Parameters> = FirstArgument<ParameterTool<S, DeviceRun>["execute"]>

export interface DeviceToolSpec<S extends Parameters> {
  readonly name: string
  readonly description: string
  readonly parameters: S
  readonly stopped?: true
  readonly maxResultChars?: number
  readonly title: string
  run(args: ArgsOf<S>, run: DeviceRun): Promise<ToolResult>
}

export interface DeviceToolDeps {
  readonly wording: DeviceWording
  bootDeadline(): AbortSignal
  installApk(run: DeviceRun, path: string): Promise<InstallResult>
}

const EXCLUSIVE_SCREEN = "screen"

function explain(error: unknown, session: DeviceSession, wording: DeviceWording): Error {
  if (error instanceof AgentCallError) {
    if (error.code === "screen_changed") {
      session.frames.forget()
      return new ScreenshotRequiredError(
        screenshotTool(wording),
        `the screen size changed (${error.message})`,
      )
    }
    const said = error.message.replace(/\{(\w+)\}/g, (_, tool: string) => toolName(wording, tool))
    return new Error(`${error.code}: ${said}`)
  }
  if (error instanceof AgentUnavailableError) {
    return new Error(
      `${error.message}. The next ${wording.prefix} call connects again; check the screen before repeating anything.`,
    )
  }
  if (error instanceof AgentResponseError) {
    return new Error(
      `${error.message}; the call may have taken effect, so check the screen before repeating it.`,
    )
  }
  return error instanceof Error ? error : new Error(String(error))
}

function argumentFields(args: object): ConnectorPreview["fields"] {
  return Object.entries(args)
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value)
      return { label, value: text.length > 300 ? `${text.slice(0, 300)}…` : text }
    })
}

export function deviceTool<const S extends Parameters>(
  spec: DeviceToolSpec<S>,
  deps: DeviceToolDeps,
): DeviceTool {
  const runNow = async (args: ArgsOf<S>, run: DeviceRun): Promise<ToolResult> => {
    if (spec.stopped === true) return spec.run(args, run)
    const { device, frames } = run.attachment
    let started: boolean
    try {
      started = (await ensureRunning(device, deps.bootDeadline(), run.signal, deps.wording)).started
    } catch (error) {
      frames.forget()
      throw error
    }
    if (!started) return spec.run(args, run)
    frames.forget()
    const result = await spec.run(args, run)
    const note = deps.wording.started
    return { ...result, text: result.text === undefined ? note : `${note}\n\n${result.text}` }
  }
  return {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    permission: { default: "allow" },
    ...(spec.stopped === true ? {} : { exclusive: EXCLUSIVE_SCREEN }),
    ...(spec.maxResultChars === undefined ? {} : { maxResultChars: spec.maxResultChars }),
    preview: (args) => ({ title: spec.title, fields: argumentFields(args) }),
    async execute(args, run) {
      try {
        return await runNow(args as ArgsOf<S>, run)
      } catch (error) {
        throw explain(error, run.attachment, deps.wording)
      }
    },
  } satisfies DeviceTool
}
