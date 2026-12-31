import type {
  ConnectorPreview,
  ConnectorRun,
  ConnectorTool,
  ParameterTool,
  ToolResult,
} from "@loutres/dsh-connectors/contract"
import { type HumanControl, USER_IN_CONTROL, withNotices } from "../../handoff"
import {
  AgentCallError,
  AgentResponseError,
  AgentUnavailableError,
  ScreenshotRequiredError,
} from "../../vm-agent"
import type { InstallResult } from "../contract"
import { requireBotInControl } from "../guard"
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
  readonly kind: "observe" | "operate"
  readonly stopped?: true
  readonly concurrent?: true
  readonly maxResultChars?: number
  readonly title: string
  check?(args: ArgsOf<S>): void
  run(args: ArgsOf<S>, run: DeviceRun): Promise<ToolResult>
}

export interface DeviceToolDeps {
  readonly wording: DeviceWording
  readonly control: HumanControl
  deadline(ms: number): AbortSignal
  now(): number
  bootDeadline(): AbortSignal
  installApk(run: DeviceRun, path: string): Promise<InstallResult>
}

const EXCLUSIVE_SCREEN = "screen"

function interruption(kind: DeviceToolSpec<Parameters>["kind"], { owned }: DeviceWording): Error {
  return new Error(
    kind === "operate"
      ? `${USER_IN_CONTROL}: a person took over ${owned} and stopped this call; part of it may have been done. Do not retry in a loop; continue with other work or ask them to hand it back.`
      : `interrupted: a person operates ${owned} and stopped this reading; call it again.`,
  )
}

function explain(
  error: unknown,
  kind: DeviceToolSpec<Parameters>["kind"],
  session: DeviceSession,
  wording: DeviceWording,
): Error {
  if (error instanceof AgentCallError) {
    if (error.code === "interrupted") return interruption(kind, wording)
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

function noticesOf(wording: DeviceWording) {
  const look = `Look again (${toolName(wording, "tree")} or ${screenshotTool(wording)}) before using earlier element ids or coordinates.`
  return {
    "control-returned": `Note: a person operated ${wording.owned} since your last action, and may not have finished. ${look}`,
    reconnected: `Note: the connection to ${wording.owned} was opened again. ${look}`,
  }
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
    ...(spec.stopped === true || spec.concurrent === true ? {} : { exclusive: EXCLUSIVE_SCREEN }),
    ...(spec.maxResultChars === undefined ? {} : { maxResultChars: spec.maxResultChars }),
    preview: (args) => ({ title: spec.title, fields: argumentFields(args) }),
    async execute(args, run) {
      const { control, wording } = deps
      const botId = run.target.id
      if (spec.kind === "operate") requireBotInControl(control, botId, wording)
      spec.check?.(args as ArgsOf<S>)
      let result: ToolResult
      try {
        result = await runNow(args as ArgsOf<S>, run)
      } catch (error) {
        throw explain(error, spec.kind, run.attachment, wording)
      }
      return withNotices(result, control.takeNotices(botId), noticesOf(wording))
    },
  } satisfies DeviceTool
}
