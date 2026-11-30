import { verifiesFrom as verifiesFromAt } from "@1outres/dsh-bot-mail"

export const GMAIL_AUTHSERV_ID = "mx.google.com"

export function verifiesFrom(header: string | undefined, fromDomain: string): boolean {
  return verifiesFromAt(header, fromDomain, GMAIL_AUTHSERV_ID)
}
