import type { BotEnvironmentBot, BotToolExecution, PluginRow } from "@loutres/dsh-bot-core"

export const ISOLATED_SERVICES = [
  "ssh",
  "guestTcp",
  "fs",
  "subprocess",
  "shell",
  "sandboxPolicy",
] as const

export const TOOL_EXECUTIONS: readonly BotToolExecution[] = ["native", "ptc"]

export const SSH_PLUGIN = "@loutres/dsh-bots/vm/ssh"
export const GUEST_TCP_PLUGIN = "@loutres/dsh-bots/vm/guest-tcp"
export const POLICY_PLUGIN = "@loutres/dsh-bots/vm/full-access-policy"
export const FS_PLUGIN = "@loutres/dsh-bots/vm/fs"
export const SANDBOX_PLUGIN = "@loutres/dsh-bots/vm/sandbox"
export const PTC_RUNTIME_PLUGIN = "@loutres/dsh-bots/vm/ptc-runtime"
export const PROGRAM_IMAGES_PLUGIN = "@loutres/dsh-bots/vm/program-images"
export const SUBPROCESS_PLUGIN = "@deepseek-ai/dsh-subprocess-ssh"
export const SHELL_PLUGIN = "@deepseek-ai/dsh-bash-local"

export interface RowSettings {
  readonly hostAliasPrefix: string
  readonly workspace: string
  readonly guestNode: string
  readonly helper: string
  readonly helperHash: string
  readonly ptcBootstrap: string
  readonly ptcBootstrapHash: string
  readonly programImages: string
  readonly ptcTimeoutMs: number
  readonly ptcMaxTimeoutMs: number
  readonly requestTimeoutMs: number
}

export interface RowContext extends RowSettings {
  readonly sshConfigDir: string
}

export function hostAliasOf(settings: Pick<RowSettings, "hostAliasPrefix">, botId: string) {
  return `${settings.hostAliasPrefix}${botId}`
}

function helperLaunch(settings: RowSettings, toolExecution: BotToolExecution) {
  const base = { kind: "node-script", node: settings.guestNode }
  return toolExecution === "ptc"
    ? { ...base, bootstrapPath: settings.ptcBootstrap, bootstrapHash: settings.ptcBootstrapHash }
    : base
}

function executionRows(settings: RowSettings, toolExecution: BotToolExecution): PluginRow[] {
  if (toolExecution === "native") return []
  return [
    { id: "env-sandbox", name: SANDBOX_PLUGIN },
    {
      id: "env-ptc-runtime",
      name: PTC_RUNTIME_PLUGIN,
      config: {
        launch: {
          kind: "node-script",
          executable: settings.guestNode,
          bootstrapPath: settings.ptcBootstrap,
        },
        executionMode: "per-call",
        timeoutMs: settings.ptcTimeoutMs,
        maxTimeoutMs: settings.ptcMaxTimeoutMs,
      },
    },
    {
      id: "env-program-images",
      name: PROGRAM_IMAGES_PLUGIN,
      config: { directory: settings.programImages },
    },
  ]
}

export function environmentRows(
  settings: RowContext,
  bot: BotEnvironmentBot,
): readonly PluginRow[] {
  return [
    {
      id: "env-ssh",
      name: SSH_PLUGIN,
      config: {
        botId: bot.id,
        host: hostAliasOf(settings, bot.id),
        configFile: `${settings.sshConfigDir}/${bot.id}.conf`,
        launch: helperLaunch(settings, bot.toolExecution),
        helper: settings.helper,
        helperHash: settings.helperHash,
        workspace: settings.workspace,
        requestTimeoutMs: settings.requestTimeoutMs,
      },
    },
    {
      id: "env-sandbox-policy",
      name: POLICY_PLUGIN,
      config: { workspaceRoot: settings.workspace },
    },
    { id: "env-guest-tcp", name: GUEST_TCP_PLUGIN },
    { id: "env-fs", name: FS_PLUGIN },
    { id: "env-subprocess", name: SUBPROCESS_PLUGIN },
    { id: "env-shell", name: SHELL_PLUGIN, config: { cwd: settings.workspace } },
    ...executionRows(settings, bot.toolExecution),
  ]
}
