import type { BotConnectorRun, ConnectorSender, ConnectorText } from "@1outres/dsh-bot-core"
import { type MailAccount, MailServerError } from "../access/mailbox"
import type { ImapSession } from "../imap/contract"
import { withImap } from "../imap/session"
import { connectionOf, sendersOf } from "../kit/tools"
import type { ReadMessage } from "../model/message"
import type { SenderJudge } from "../senders/sender"
import type { SentDrafts } from "../state/sent-drafts"
import type { SentMessages } from "../state/sent-messages"
import type { FolderPolicy, MailService } from "./policy"

export type ServerErrorText = (error: MailServerError) => string

export interface MailOptions {
  readonly service: MailService
  readonly folders: FolderPolicy
  readonly describeServerError: ServerErrorText
  readonly sender: SenderJudge
  readonly senderVerification: ConnectorText
}

export async function explained<T>(options: MailOptions, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof MailServerError)) throw error
    throw new MailServerError(error.problem, options.describeServerError(error))
  }
}

export interface MailToolsOptions extends MailOptions {
  readonly sent: SentMessages
  readonly sentDrafts: SentDrafts
  readonly now: () => number
  readonly newId: () => string
}

export type MailRun<H extends MailAccount> = BotConnectorRun<undefined, H>

export function accountOf<H extends MailAccount>(run: MailRun<H>): MailAccount {
  return connectionOf(run).access
}

export function withServer<T>(
  options: MailOptions,
  mailbox: MailAccount["mailbox"],
  signal: AbortSignal,
  work: (imap: ImapSession) => Promise<T>,
): Promise<T> {
  return explained(options, () => withImap(mailbox, signal, work))
}

export function withMailbox<H extends MailAccount, T>(
  options: MailOptions,
  run: MailRun<H>,
  work: (imap: ImapSession) => Promise<T>,
): Promise<T> {
  return withServer(options, accountOf(run).mailbox, run.signal, work)
}

export function senderOf<H extends MailAccount>(
  options: MailOptions,
  run: MailRun<H>,
  message: ReadMessage,
): ConnectorSender {
  return options.sender(message, accountOf(run).addresses)
}

export function requireVisible<H extends MailAccount>(
  options: MailOptions,
  run: MailRun<H>,
  item: { readonly id: string; readonly message: ReadMessage },
): void {
  sendersOf(run).require(senderOf(options, run, item.message), `message ${item.id}`)
}
