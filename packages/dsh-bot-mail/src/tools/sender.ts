import type { BotConnectorRun } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import { accountEmail, connectionOf } from "../kit/tools"
import { sameAddress } from "../model/addresses"
import type { OriginalFacts } from "../model/outgoing"
import { chooseSenderAddress } from "../model/sender"

export interface SenderAddresses {
  readonly main: string
  readonly own: readonly string[]
}

export type OutgoingSender<A, H> =
  | { readonly kind: "account-only" }
  | {
      readonly kind: "choose"
      readonly addresses: (run: BotConnectorRun<A, H>) => SenderAddresses
    }

export interface ChosenSender {
  readonly from: string
  readonly addresses: SenderAddresses
}

function imapAddresses<H extends MailAccount>(run: BotConnectorRun<undefined, H>): SenderAddresses {
  const account = connectionOf(run).access
  const email = accountEmail(run)
  const main = account.addresses.find((address) => sameAddress(address, email))
  if (main === undefined) {
    throw new Error(
      `the main address ${email} is not an address of this account; use one of: ${account.addresses.join(", ")}`,
    )
  }
  return { main, own: account.addresses }
}

export function imapSender<H extends MailAccount>(): OutgoingSender<undefined, H> {
  return { kind: "choose", addresses: imapAddresses }
}

export function senderAddresses<A, H>(
  sender: OutgoingSender<A, H>,
  run: BotConnectorRun<A, H>,
): SenderAddresses {
  if (sender.kind === "choose") return sender.addresses(run)
  const main = accountEmail(run)
  return { main, own: [main] }
}

export function chosenSender<A, H>(
  sender: OutgoingSender<A, H>,
  run: BotConnectorRun<A, H>,
  requested: string | undefined,
  original?: OriginalFacts,
): ChosenSender {
  if (sender.kind === "account-only" && requested !== undefined) {
    throw new Error("this account cannot choose the sender address")
  }
  const addresses = senderAddresses(sender, run)
  return {
    from: chooseSenderAddress({
      requested,
      own: addresses.own,
      main: addresses.main,
      original,
    }),
    addresses,
  }
}
