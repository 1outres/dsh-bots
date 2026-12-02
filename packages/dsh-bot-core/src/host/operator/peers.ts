import type { DshPeer } from "./dsh"
import { type BotPrincipal, type BotPrincipalVia, botPrincipal } from "./principal"

export interface BotPeersDeps {
  create(principal: BotPrincipal): DshPeer
  warn(message: string): void
}

export interface BotPeers {
  peerOf(botId: string, via: BotPrincipalVia): DshPeer
  forget(keep: (botId: string) => boolean): Promise<void>
}

const keyOf = (botId: string, via: BotPrincipalVia) => `${via}:${botId}`

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createBotPeers(deps: BotPeersDeps): BotPeers {
  const peers = new Map<string, { readonly botId: string; readonly peer: DshPeer }>()

  return {
    peerOf(botId, via) {
      const key = keyOf(botId, via)
      const held = peers.get(key)
      if (held !== undefined && !held.peer.signal.aborted) return held.peer
      const peer = deps.create(botPrincipal(botId, via))
      peers.set(key, { botId, peer })
      return peer
    },
    async forget(keep) {
      const gone = [...peers].filter(([, entry]) => !keep(entry.botId))
      for (const [key] of gone) peers.delete(key)
      await Promise.all(
        gone.map(async ([, entry]) => {
          try {
            await entry.peer.dispose()
          } catch (error) {
            deps.warn(
              `bot-core: could not close a Peer of bot "${entry.botId}": ${messageOf(error)}`,
            )
          }
        }),
      )
    },
  }
}
