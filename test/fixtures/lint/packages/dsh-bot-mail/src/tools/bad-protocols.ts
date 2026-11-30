import { ImapFlow } from "imapflow"
import SMTPConnection from "nodemailer/lib/smtp-connection"
import PostalMime from "postal-mime"

export const values: unknown[] = [ImapFlow, SMTPConnection, PostalMime]
