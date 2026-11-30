import type { BotConnectorSenderSource, SenderRecipient } from "@1outres/dsh-bot-core"
import { countRecipients } from "@1outres/dsh-bot-mail"
import type { Google } from "../google"
import { type ReadMessage, readMessage } from "./message"
import { SENT_LABEL } from "./sender"

const PAGE = 100
const BATCH = 20
const RECIPIENT_HEADERS = ["To", "Cc", "Bcc"]

export function gmailSenders(google: Google): BotConnectorSenderSource {
  return {
    kind: "email",
    verification: {
      en: "Mail whose sender Gmail could not verify (DKIM or DMARC)",
      ja: "Gmail が送信元を確認できなかったメール（DKIM / DMARC）",
    },
    recipients: ({ connection, limit, signal }) =>
      google.as(connection, async ({ gmail }) => {
        const ids: string[] = []
        let pageToken: string | undefined
        while (ids.length < limit) {
          signal.throwIfAborted()
          const listed = await gmail.users.messages.list({
            userId: "me",
            labelIds: [SENT_LABEL],
            maxResults: Math.min(PAGE, limit - ids.length),
            ...(pageToken === undefined ? {} : { pageToken }),
          })
          for (const item of listed.data.messages ?? []) if (item.id) ids.push(item.id)
          pageToken = listed.data.nextPageToken ?? undefined
          if (pageToken === undefined) break
        }
        const own = connection.info.account.email
        const messages: ReadMessage[] = []
        for (let start = 0; start < ids.length; start += BATCH) {
          signal.throwIfAborted()
          const batch = await Promise.all(
            ids
              .slice(start, start + BATCH)
              .map((id) =>
                gmail.users.messages
                  .get({ userId: "me", id, format: "metadata", metadataHeaders: RECIPIENT_HEADERS })
                  .then((response) => readMessage(response.data)),
              ),
          )
          messages.push(...batch)
        }
        const recipients: SenderRecipient[] = countRecipients(
          messages,
          own === undefined ? [] : [own],
        )
        return { scanned: ids.length, recipients }
      }),
  }
}
