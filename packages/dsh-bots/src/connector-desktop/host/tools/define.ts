import type { BotVaultAccess } from "@loutres/dsh-bot-core/capabilities"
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
import { DESKTOP_SCREENSHOT_TOOL } from "../../shared/connector"
import type { DesktopControl, DesktopNotice } from "../control"
import { type DesktopBotContext, desktopRunOf } from "../run"
import type { DesktopSession } from "../session"

export type Parameters = NonNullable<ConnectorTool["parameters"]>
type PlatformRun = ConnectorRun<unknown, DesktopSession>
type Parameters_<F> = F extends (...args: infer P) => unknown ? P : never
export type ArgsOf<S extends Parameters> = Parameters_<ParameterTool<S, PlatformRun>["execute"]>[0]

export type DesktopRun = DesktopBotContext & {
  readonly trigger: import("@loutres/dsh-connectors/contract").ConnectorTrigger
  readonly caller?: import("../run").DesktopCaller
  readonly attachment: DesktopSession
  readonly vault?: BotVaultAccess
}

export type DesktopToolDefinition = ConnectorTool<unknown, DesktopSession>

export type ToolKind = "observe" | "operate"

export interface DesktopToolSpec<S extends Parameters> {
  readonly name: string
  readonly description: string
  readonly parameters: S
  readonly kind: ToolKind | ((args: ArgsOf<S>) => ToolKind)
  readonly concurrent?: true
  readonly vault?: true
  readonly maxResultChars?: number
  preview(args: ArgsOf<S>): ConnectorPreview
  run(args: ArgsOf<S>, run: DesktopRun): Promise<ToolResult>
}

export interface DesktopToolDeps {
  readonly control: DesktopControl
}

export const EXCLUSIVE_DISPLAY = "display"
export const USER_IN_CONTROL = "USER_IN_CONTROL"

const NOTICES: Record<DesktopNotice, string> = {
  "control-returned":
    "Note: a person operated this desktop since your last action, so the screen may have changed. Look again (desktop_tree or desktop_screenshot) before using earlier element ids or coordinates.",
  reconnected:
    "Note: the connection to the desktop was opened again: the earlier screenshot no longer maps coordinates and element ids may be stale. Take a new desktop_tree or desktop_screenshot; the previous call was not repeated.",
}

export function explain(error: unknown, session: DesktopSession): Error {
  if (error instanceof ScreenshotRequiredError) return error
  if (error instanceof AgentCallError) {
    if (error.code === "screen_changed") {
      session.frames.forget()
      return new ScreenshotRequiredError(
        DESKTOP_SCREENSHOT_TOOL,
        `the screen size changed (${error.message})`,
      )
    }
    return new Error(`${error.code}: ${error.message}`)
  }
  if (error instanceof AgentUnavailableError) {
    return new Error(
      `${error.message}. The next desktop call connects again; check the screen before repeating anything.`,
    )
  }
  if (error instanceof AgentResponseError) {
    return new Error(
      `${error.message}; the call may have taken effect, so check the screen before repeating it.`,
    )
  }
  return error instanceof Error ? error : new Error(String(error))
}

function withNotices(result: ToolResult, notices: readonly DesktopNotice[]): ToolResult {
  if (notices.length === 0) return result
  const lines = notices.map((notice) => NOTICES[notice])
  return {
    ...result,
    text: [...lines, ...(result.text === undefined ? [] : [result.text])].join("\n\n"),
  }
}

export function argumentFields(args: object): ConnectorPreview["fields"] {
  return Object.entries(args)
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value)
      return { label, value: text.length > 300 ? `${text.slice(0, 300)}…` : text }
    })
}

export function desktopTool<const S extends Parameters>(
  spec: DesktopToolSpec<S>,
  deps: DesktopToolDeps,
): DesktopToolDefinition {
  const tool: ConnectorTool<unknown, DesktopSession> = {
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    permission: { default: "allow" },
    ...(spec.concurrent === true ? {} : { exclusive: EXCLUSIVE_DISPLAY }),
    ...(spec.maxResultChars === undefined ? {} : { maxResultChars: spec.maxResultChars }),
    ...(spec.vault === true ? { requires: ["bot.vault"] as const } : {}),
    preview: (args) => spec.preview(args as ArgsOf<S>),
    async execute(args, run) {
      const typed = args as ArgsOf<S>
      const kind = typeof spec.kind === "function" ? spec.kind(typed) : spec.kind
      if (kind === "operate" && deps.control.view(run.target.id).controller === "human") {
        throw new Error(
          `${USER_IN_CONTROL}: a person is operating this desktop now. Do not retry in a loop; continue with other work or ask them to hand it back.`,
        )
      }
      const desktopRun = desktopRunOf(run, spec.vault === true)
      let result: ToolResult
      try {
        result = await spec.run(typed, desktopRun)
      } catch (error) {
        throw explain(error, desktopRun.attachment)
      }
      return withNotices(result, deps.control.takeNotices(desktopRun.subject.id))
    },
  }
  return tool
}
