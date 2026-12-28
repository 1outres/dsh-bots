import type {
  ConnectorJson,
  ConnectorJsonObject,
  ConnectorPreview,
  ConnectorRun,
  ConnectorTool,
  ParameterTool,
  ToolJsonSchema,
  ToolPermissionDefault,
  ToolResult,
} from "@loutres/dsh-connectors/contract"
import { type BrowserRun, browserRunOf } from "./run"
import type { BrowserAttachment } from "./session"

export type BrowserToolDefinition = ConnectorTool<unknown, BrowserAttachment>
export type BrowserParameters = NonNullable<ConnectorTool["parameters"]>
type PlatformRun = ConnectorRun<unknown, BrowserAttachment>
type Parameters_<F> = F extends (...args: infer P) => unknown ? P : never
export type BrowserArgsOf<S extends BrowserParameters> = Parameters_<
  ParameterTool<S, PlatformRun>["execute"]
>[0]

interface BrowserToolBase<Args> {
  readonly name: string
  readonly description: string
  readonly permission?: "allow" | "disallow" | ToolPermissionDefault
  readonly vault?: true
  readonly ask?: { readonly waitMs?: number; readonly ttlMs?: number }
  readonly exclusive?: string
  readonly readOnly?: boolean
  readonly maxResultChars?: number
  snapshot?(args: Args, run: BrowserRun): Promise<ConnectorJson>
  preview(args: Args, snapshot: ConnectorJson | undefined): ConnectorPreview
  recheck?(
    args: Args,
    run: BrowserRun,
  ): Promise<{ readonly proceed: true } | { readonly proceed: false; readonly reason: string }>
  execute(args: Args, run: BrowserRun): Promise<ToolResult>
}

export interface BrowserParameterToolSpec<S extends BrowserParameters>
  extends BrowserToolBase<BrowserArgsOf<S>> {
  readonly parameters: S
  readonly inputSchema?: never
}

export interface BrowserSchemaToolSpec extends BrowserToolBase<ConnectorJsonObject> {
  readonly inputSchema: ToolJsonSchema
  readonly parameters?: never
}

function platformTool<Args>(spec: BrowserToolBase<Args>): BrowserToolDefinition {
  const { vault, permission, execute, snapshot, preview, recheck, ...rest } = spec
  return {
    ...rest,
    permission:
      typeof permission === "string"
        ? { default: permission }
        : (permission ?? { default: "allow" }),
    ...(vault === true ? { requires: ["bot.vault"] as const } : {}),
    ...(snapshot === undefined
      ? {}
      : {
          snapshot: (args: unknown, run: PlatformRun) =>
            snapshot(args as Args, browserRunOf(run, vault === true)),
        }),
    preview: (args: unknown, value: ConnectorJson | undefined) => preview(args as Args, value),
    ...(recheck === undefined
      ? {}
      : {
          recheck: (args: unknown, run: PlatformRun) =>
            recheck(args as Args, browserRunOf(run, vault === true)),
        }),
    execute: (args: unknown, run: PlatformRun) =>
      execute(args as Args, browserRunOf(run, vault === true)),
  } as BrowserToolDefinition
}

export function browserTool<const S extends BrowserParameters>(
  spec: BrowserParameterToolSpec<S>,
): BrowserToolDefinition {
  return platformTool(spec)
}

export function browserSchemaTool(spec: BrowserSchemaToolSpec): BrowserToolDefinition {
  return platformTool(spec)
}

export interface DesktopOperated {
  view(botId: string): { readonly controller: "agent" | "human" }
}

export function withDesktopControl(
  tool: BrowserToolDefinition,
  desktop: DesktopOperated,
): BrowserToolDefinition {
  if (tool.readOnly === true) return tool
  return {
    ...tool,
    async execute(args, run) {
      if (desktop.view(run.target.id).controller === "human") {
        throw new Error(
          `USER_IN_CONTROL: a person is operating this bot's desktop, so browser_${tool.name} did not run. Its reading tools still work; wait until they hand it back, then look again (the page may have changed).`,
        )
      }
      return (tool.execute as (args: unknown, run: PlatformRun) => Promise<ToolResult>)(args, run)
    },
  } as BrowserToolDefinition
}
