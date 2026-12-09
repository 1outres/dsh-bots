import type { BotEnvironmentView } from "../../shared/environment"
import type { EnvironmentClient } from "../environment/client"
import type { Observable } from "../observable"
import type { FeedState } from "../remote-feed"
import { type BotsState, snapshotOf } from "../session-classification"

export interface McpLoadBot {
  readonly id: string
  readonly name: string
}

type EnvironmentOf = (botId: string) => FeedState<BotEnvironmentView>

const runs = (state: FeedState<BotEnvironmentView>): boolean =>
  state.status === "ready" && state.value.application.state === "applied"

export function readyBotsOf(bots: BotsState, environmentOf: EnvironmentOf): readonly McpLoadBot[] {
  return (snapshotOf(bots)?.bots ?? [])
    .filter((bot) => runs(environmentOf(bot.id)))
    .map((bot) => ({ id: bot.id, name: bot.name }))
}

const botIdsOf = (bots: BotsState): readonly string[] =>
  (snapshotOf(bots)?.bots ?? []).map((bot) => bot.id)

const sameBots = (left: readonly McpLoadBot[], right: readonly McpLoadBot[]): boolean =>
  left.length === right.length &&
  left.every((bot, index) => bot.id === right[index]?.id && bot.name === right[index]?.name)

export function followLoadBots(
  bots: Observable<BotsState>,
  environment: Pick<EnvironmentClient, "bot">,
): Observable<readonly McpLoadBot[]> {
  let current: readonly McpLoadBot[] = []
  const read = (): readonly McpLoadBot[] => {
    const next = readyBotsOf(bots.getSnapshot(), (botId) => environment.bot(botId).getSnapshot())
    if (!sameBots(current, next)) current = next
    return current
  }
  return {
    getSnapshot: read,
    subscribe(listener) {
      const followed = new Map<string, () => void>()
      let last = read()
      const changed = () => {
        const next = read()
        if (next === last) return
        last = next
        listener()
      }
      const follow = () => {
        const ids = botIdsOf(bots.getSnapshot())
        for (const [botId, stop] of followed) {
          if (ids.includes(botId)) continue
          stop()
          followed.delete(botId)
        }
        for (const botId of ids) {
          if (!followed.has(botId)) followed.set(botId, environment.bot(botId).subscribe(changed))
        }
      }
      const stopBots = bots.subscribe(() => {
        follow()
        changed()
      })
      follow()
      return () => {
        stopBots()
        for (const stop of followed.values()) stop()
        followed.clear()
      }
    },
  }
}
