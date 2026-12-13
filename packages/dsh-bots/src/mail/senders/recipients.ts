import type { BotConnectorSenderSource } from "@loutres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import type { ReadMessage } from "../model/message"
import { countRecipients } from "../model/recipients"
import { type MailOptions, withServer } from "../tools/context"
import { newestUids } from "../tools/order"
import { readItems } from "../tools/reading"

const BATCH = 50

export function mailSenders<H extends MailAccount>(
  options: MailOptions,
): BotConnectorSenderSource<H> {
  return {
    kind: "email",
    verification: options.senderVerification,
    recipients: ({ connection, limit, signal }) =>
      withServer(options, connection.access.mailbox, signal, async (imap) => {
        const sent = await imap.open(options.folders.sent, "read")
        const uids = (await newestUids(imap, await imap.search({})))
          .slice(0, limit)
          .map((each) => each.uid)
        const messages: ReadMessage[] = []
        for (let start = 0; start < uids.length; start += BATCH) {
          signal.throwIfAborted()
          const items = await readItems(imap, sent, uids.slice(start, start + BATCH))
          messages.push(...items.map((item) => item.message))
        }
        const email = connection.info.account.email
        const own = [...connection.access.addresses, ...(email === undefined ? [] : [email])]
        return { scanned: uids.length, recipients: countRecipients(messages, own) }
      }),
  }
}
