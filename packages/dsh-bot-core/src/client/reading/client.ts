import type { MainTimelinePosition } from "../../shared/main-view"
import type { Observable } from "../observable"
import type { BotReadingRemote, RemoteMount } from "../remote"
import { mountedRemote, unwrap } from "../remote-feed"

export interface ReadingClient {
  readonly generation: Observable<object | undefined>
  acknowledge(botId: string, through: MainTimelinePosition, revision: number): Promise<void>
  markRead(botId: string): Promise<void>
  markUnread(botId: string): Promise<void>
}

export function createReadingClient(
  mount: Promise<RemoteMount>,
  generation: Observable<object | undefined>,
): ReadingClient {
  const face = async (): Promise<BotReadingRemote> => (await mountedRemote(mount)).botReading
  return {
    generation,
    async acknowledge(botId, through, revision) {
      unwrap(await (await face()).acknowledge(botId, through, revision))
    },
    async markRead(botId) {
      unwrap(await (await face()).markRead(botId))
    },
    async markUnread(botId) {
      unwrap(await (await face()).markUnread(botId))
    },
  }
}
