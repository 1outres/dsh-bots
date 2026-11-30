import type { BotWebCapability, BotWebSettings } from "../../shared/web"
import { DEFAULT_WEB_SETTINGS } from "../../shared/web"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import { WEB_SETTINGS_KEY } from "./domain"

export interface WebSettingsStoreDeps {
  readonly queue: WriteQueue
  webSettings: BotTable<BotWebSettings>
}

export interface WebSettingsStore {
  current(): BotWebSettings
  setEnabled(capability: BotWebCapability, enabled: boolean): Promise<BotWebSettings>
  subscribe(listener: () => void): () => void
}

export async function openWebSettingsStore(deps: WebSettingsStoreDeps): Promise<WebSettingsStore> {
  const { webSettings } = deps
  let current = webSettings.get(WEB_SETTINGS_KEY)
  if (current === undefined) {
    await webSettings.put(WEB_SETTINGS_KEY, DEFAULT_WEB_SETTINGS)
    current = DEFAULT_WEB_SETTINGS
  }
  const listeners = new Set<() => void>()
  return {
    current: () => current as BotWebSettings,
    setEnabled: (capability, enabled) =>
      deps.queue.run(async () => {
        const before = current as BotWebSettings
        if (before[capability] === enabled) return before
        const next: BotWebSettings = { ...before, [capability]: enabled }
        await webSettings.put(WEB_SETTINGS_KEY, next)
        current = next
        for (const listener of [...listeners]) listener()
        return next
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
