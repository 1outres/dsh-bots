import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { BotInboxRemote, RemoteMount } from "../remote"
import { mountedRemote, unwrap } from "../remote-feed"

export interface InboxClient {
  delivery(botId: string, entryId: string): Promise<ConnectorEventDelivery | undefined>
  setDelivery(
    botId: string,
    entryId: string,
    delivery: ConnectorEventDelivery,
  ): Promise<ConnectorEventDelivery | undefined>
}

async function inboxOf(mount: Promise<RemoteMount>): Promise<BotInboxRemote> {
  return (await mountedRemote(mount)).botInbox
}

export function createInboxClient(mount: Promise<RemoteMount>): InboxClient {
  return {
    async delivery(botId, entryId) {
      return unwrap(await (await inboxOf(mount)).delivery(botId, entryId))
    },
    async setDelivery(botId, entryId, delivery) {
      return unwrap(await (await inboxOf(mount)).setDelivery(botId, entryId, delivery))
    },
  }
}
