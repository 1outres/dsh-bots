import type { ChannelTargets } from "./targets"
import { someChannels } from "./targets"

export type MainMessageOrigin =
  | { readonly kind: "web" }
  | { readonly kind: "channel"; readonly channelId: string }

export interface MainOrigins {
  remember(botId: string, requestId: string, origin: MainMessageOrigin): void
  forget(botId: string, requestId: string): void
  targetsOf(botId: string, requestId: string): ChannelTargets | undefined
  discard(botId: string): void
  keep(alive: (botId: string) => boolean): void
}

const targetsOfOrigin = (origin: MainMessageOrigin): ChannelTargets =>
  origin.kind === "web" ? someChannels([]) : someChannels([origin.channelId])

export function createMainOrigins(deps: { readonly kept: number }): MainOrigins {
  const byBot = new Map<string, Map<string, MainMessageOrigin>>()
  return {
    remember(botId, requestId, origin) {
      const requests = byBot.get(botId) ?? new Map<string, MainMessageOrigin>()
      byBot.set(botId, requests)
      requests.delete(requestId)
      requests.set(requestId, origin)
      while (requests.size > deps.kept) {
        const oldest = requests.keys().next()
        if (oldest.done === true) break
        requests.delete(oldest.value)
      }
    },
    forget(botId, requestId) {
      byBot.get(botId)?.delete(requestId)
    },
    targetsOf(botId, requestId) {
      const origin = byBot.get(botId)?.get(requestId)
      return origin === undefined ? undefined : targetsOfOrigin(origin)
    },
    discard(botId) {
      byBot.delete(botId)
    },
    keep(alive) {
      for (const botId of [...byBot.keys()]) {
        if (!alive(botId)) byBot.delete(botId)
      }
    },
  }
}
