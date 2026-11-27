import type { BotEnvironmentBot, BotPresetChange } from "../../contract"
import type { BotOverlay, BotPresetPreview, BotPresetState } from "../../shared/preset"
import { type BotToolExecution, parseToolExecution } from "../../shared/tool-execution"
import type { BotPresetSource, PresetCheck } from "./realize"

export type PresetConfigurationReason = "not-found" | "invalid" | "refused"

export class PresetConfigurationError extends Error {
  constructor(
    readonly reason: PresetConfigurationReason,
    message: string,
  ) {
    super(message)
    this.name = "PresetConfigurationError"
  }
}

export interface PresetSourceChange {
  readonly template?: string
  readonly overlay?: BotOverlay
  readonly toolExecution?: BotToolExecution
}

export interface PresetConfiguratorDeps {
  source(botId: string): BotPresetSource | undefined
  parse(change: BotPresetChange): { readonly template?: string; readonly overlay?: BotOverlay }
  store(
    botId: string,
    change: PresetSourceChange,
    validate: (merged: BotPresetSource) => void,
  ): Promise<void>
  check(botId: string, source: BotPresetSource): PresetCheck
  preview(botId: string, source: BotPresetSource): BotPresetPreview
  prepare(bot: BotEnvironmentBot): Promise<void>
  reconcile(botId: string): void
  refresh(botId: string): Promise<BotPresetState | undefined>
  state(botId: string): BotPresetState | undefined
}

export interface PresetConfigurator {
  preview(botId: string, change: BotPresetChange): BotPresetPreview
  configure(botId: string, change: BotPresetChange): Promise<BotPresetState>
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createPresetConfigurator(deps: PresetConfiguratorDeps): PresetConfigurator {
  const requireSource = (botId: string): BotPresetSource => {
    const source = deps.source(botId)
    if (source === undefined) {
      throw new PresetConfigurationError("not-found", `bot "${botId}" does not exist`)
    }
    return source
  }

  const sourceChangeOf = (change: BotPresetChange): PresetSourceChange => {
    try {
      return {
        ...deps.parse(change),
        ...(change.toolExecution === undefined
          ? {}
          : { toolExecution: parseToolExecution(change.toolExecution) }),
      }
    } catch (error) {
      throw new PresetConfigurationError("invalid", describe(error))
    }
  }

  const composes = (botId: string, source: BotPresetSource) => {
    const result = deps.check(botId, source)
    if (!result.ok) throw new PresetConfigurationError("refused", result.problem)
  }

  const prepared = async (botId: string, source: BotPresetSource, next: BotToolExecution) => {
    try {
      await deps.prepare({ id: botId, name: source.name, toolExecution: next })
    } catch (error) {
      throw new PresetConfigurationError("refused", describe(error))
    }
  }

  return {
    preview(botId, change) {
      const source = requireSource(botId)
      return deps.preview(botId, { ...source, ...sourceChangeOf(change) })
    },

    async configure(botId, change) {
      const source = requireSource(botId)
      const next = sourceChangeOf(change)
      composes(botId, { ...source, ...next })
      const switched =
        next.toolExecution !== undefined && next.toolExecution !== source.toolExecution
      if (switched && next.toolExecution === "ptc") await prepared(botId, source, "ptc")
      await deps.store(botId, next, (merged) => composes(botId, merged))
      if (switched) deps.reconcile(botId)
      const state = await deps.refresh(botId)
      if (state === undefined) {
        throw new PresetConfigurationError("not-found", `bot "${botId}" does not exist`)
      }
      return deps.state(botId) ?? state
    },
  }
}
