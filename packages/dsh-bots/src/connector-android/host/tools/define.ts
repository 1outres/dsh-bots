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
} from "../../../vm-agent"
import { ANDROID_SCREENSHOT_TOOL } from "../../shared/connector"
import { ensureRunning } from "../device/running"
import type { AndroidSession } from "../session"

export type Parameters = NonNullable<ConnectorTool["parameters"]>
export type AndroidRun = ConnectorRun<unknown, AndroidSession>
export type AndroidToolDefinition = ConnectorTool<unknown, AndroidSession>
type FirstArgument<F> = F extends (first: infer A, ...rest: never[]) => unknown ? A : never
export type ArgsOf<S extends Parameters> = FirstArgument<ParameterTool<S, AndroidRun>["execute"]>

export interface AndroidToolSpec<S extends Parameters> {
  readonly name: string
  readonly description: string
  readonly parameters: S
  readonly stopped?: true
  readonly maxResultChars?: number
  readonly title: string
  run(args: ArgsOf<S>, run: AndroidRun): Promise<ToolResult>
}

export interface AndroidToolDeps {
  bootDeadline(): AbortSignal
}

const EXCLUSIVE_SCREEN = "screen"
const STARTED =
  "Note: Android was stopped and has been started for this call. Earlier element ids and screenshots no longer count."

function explain(error: unknown, session: AndroidSession): Error {
  if (error instanceof AgentCallError) {
    if (error.code === "screen_changed") {
      session.frames.forget()
      return new ScreenshotRequiredError(
        ANDROID_SCREENSHOT_TOOL,
        `the screen size changed (${error.message})`,
      )
    }
    return new Error(`${error.code}: ${error.message}`)
  }
  if (error instanceof AgentUnavailableError) {
    return new Error(
      `${error.message}. The next android call connects again; check the screen before repeating anything.`,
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

export function androidTool<const S extends Parameters>(
  spec: AndroidToolSpec<S>,
  deps: AndroidToolDeps,
): AndroidToolDefinition {
  const runNow = async (args: ArgsOf<S>, run: AndroidRun): Promise<ToolResult> => {
    if (spec.stopped === true) return spec.run(args, run)
    const { device, frames } = run.attachment
    let started: boolean
    try {
      started = (await ensureRunning(device, deps.bootDeadline(), run.signal)).started
    } catch (error) {
      frames.forget()
      throw error
    }
    if (!started) return spec.run(args, run)
    frames.forget()
    const result = await spec.run(args, run)
    return { ...result, text: result.text === undefined ? STARTED : `${STARTED}\n\n${result.text}` }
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
        throw explain(error, run.attachment)
      }
    },
  } satisfies AndroidToolDefinition
}
