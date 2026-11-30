import { DEFAULT_HEARTBEAT, type HeartbeatSettings } from "../../shared/heartbeat"
import type { BotTable } from "../registry"
import type { WriteQueue } from "../storage/lifetime"
import type { HeartbeatSettingsRecord } from "./domain"

export interface HeartbeatStoreDeps {
  readonly queue: WriteQueue
  readonly heartbeatSettings: BotTable<HeartbeatSettingsRecord>
}

export interface HeartbeatStore {
  get(botId: string): HeartbeatSettings
  set(botId: string, settings: HeartbeatSettings): Promise<void>
  purge(keep: (botId: string) => boolean): Promise<void>
  subscribe(listener: (botId: string) => void): () => void
}

export function createHeartbeatStore(deps: HeartbeatStoreDeps): HeartbeatStore {
  const { heartbeatSettings } = deps
  const listeners = new Set<(botId: string) => void>()
  const changed = (botId: string) => {
    for (const listener of [...listeners]) listener(botId)
  }
  return {
    get: (botId) => heartbeatSettings.get(botId) ?? DEFAULT_HEARTBEAT,
    set: (botId, settings) =>
      deps.queue.run(async () => {
        await heartbeatSettings.put(botId, {
          enabled: settings.enabled,
          intervalMinutes: settings.intervalMinutes,
          ...(settings.activeHours === undefined
            ? {}
            : {
                activeHours: { start: settings.activeHours.start, end: settings.activeHours.end },
              }),
        })
        changed(botId)
      }),
    purge: (keep) =>
      deps.queue.run(async () => {
        for (const [botId] of [...heartbeatSettings.entries()]) {
          if (keep(botId)) continue
          await heartbeatSettings.delete(botId)
          changed(botId)
        }
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
