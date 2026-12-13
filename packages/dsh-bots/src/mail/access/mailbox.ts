export type MailTls = "starttls" | "implicit"

export interface MailServer {
  readonly host: string
  readonly port: number
  readonly tls: MailTls
  readonly certificate: string
}

export interface MailboxAccess {
  readonly imap: MailServer
  readonly smtp: MailServer
  readonly username: string
  readonly password: string
}

export interface MailAccount {
  readonly mailbox: MailboxAccess
  readonly addresses: readonly string[]
}

export type MailServerProblem = "login" | "tls" | "certificate" | "connection" | "server"

export class MailServerError extends Error {
  override readonly name = "MailServerError"
  constructor(
    readonly problem: MailServerProblem,
    message: string,
  ) {
    super(message)
  }
}
