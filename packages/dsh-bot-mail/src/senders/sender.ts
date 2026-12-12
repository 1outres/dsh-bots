import type { ConnectorSender } from "@loutres/dsh-bot-core"
import { type Mailbox, sameAddress } from "../model/addresses"
import { fieldsNamed, type ReadMessage } from "../model/message"

export type SenderJudge = (message: ReadMessage, own: readonly string[]) => ConnectorSender

export function singleFrom(message: ReadMessage): Mailbox | undefined {
  const headers = fieldsNamed(message, "from")
  const mailboxes = message.fromMailboxes
  if (headers.length !== 1 || mailboxes === undefined || mailboxes.length !== 1) return undefined
  return mailboxes[0]
}

export function isOwn(address: string, own: readonly string[]): boolean {
  return own.some((item) => sameAddress(item, address))
}
