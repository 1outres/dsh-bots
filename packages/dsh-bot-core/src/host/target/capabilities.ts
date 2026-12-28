import type {
  Capabilities,
  CapabilityKey,
  CapabilityScope,
  ProcessSpec,
  TargetCapabilities,
  TargetRef,
} from "@loutres/dsh-connectors/contract"
import type { BotEnvironment, BotIdentity } from "../../capabilities-contract"
import type { VaultAccess } from "../vaults/access"

export const BOT_CAPABILITY_KEYS = [
  "files.read",
  "files.write",
  "process",
  "bot.environment",
  "bot.vault",
  "bot.identity",
] as const satisfies readonly CapabilityKey[]

export interface BotCapabilitiesDeps {
  readonly environment: (botId: string) => BotEnvironment
  readonly vault: Pick<VaultAccess, "forRun">
  readonly identity: (botId: string) => BotIdentity | undefined
}

export function createBotCapabilities(
  deps: BotCapabilitiesDeps,
): (target: TargetRef) => TargetCapabilities {
  const open = <K extends CapabilityKey>(
    botId: string,
    key: K,
    scope: CapabilityScope,
  ): Capabilities[K] => {
    const environment = deps.environment(botId)
    switch (key) {
      case "files.read":
        return {
          root: environment.workspace,
          readFile: (path, options) =>
            environment.readFile(path, {
              maxBytes: options.maxBytes,
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            }),
        } as Capabilities[K]
      case "files.write":
        return {
          root: environment.workspace,
          writeFile: (path, data, options) =>
            environment.writeFile(path, data, {
              ...(options?.mode === undefined ? {} : { mode: options.mode }),
              ...(options?.signal === undefined ? {} : { signal: options.signal }),
            }),
        } as Capabilities[K]
      case "process": {
        const process: Capabilities["process"] = {
          location: "isolated",
          review: () => ({ kind: "allowed" }),
          spawn: (spec: ProcessSpec, signal: AbortSignal) =>
            environment.spawn({
              argv: spec.argv,
              ...(spec.cwd === undefined ? {} : { cwd: spec.cwd }),
              ...(spec.env === undefined ? {} : { env: spec.env }),
              signal,
            }),
        }
        return process as Capabilities[K]
      }
      case "bot.environment":
        return environment as Capabilities[K]
      case "bot.vault": {
        if (scope.tool === undefined) {
          throw new Error("bot.vault is available only to a connector tool")
        }
        const connector = scope.entry.connector ?? scope.entry.source
        const run = deps.vault.forRun({
          botId,
          connector,
          tool: scope.tool,
          ...(scope.sessionId === undefined ? {} : { sessionId: scope.sessionId }),
          signal: scope.signal,
        })
        const release = () => run.release()
        if (scope.lifetime.aborted) {
          release()
          throw new Error("the run has already ended")
        }
        scope.lifetime.addEventListener("abort", release, { once: true })
        return run.access as Capabilities[K]
      }
      case "bot.identity": {
        const identity = deps.identity(botId)
        if (identity === undefined) throw new Error(`bot "${botId}" does not exist`)
        return identity as Capabilities[K]
      }
      default:
        throw new Error(`the bot target has no "${String(key)}" capability`)
    }
  }
  return (target) => ({
    keys: BOT_CAPABILITY_KEYS,
    open: (key, scope) => open(target.id, key, scope),
  })
}
