import type { ImapSession, MailDate } from "../imap/contract"

export const newestFirst = (a: MailDate, b: MailDate) =>
  b.internalDate - a.internalDate || b.uid - a.uid

export async function newestUids(imap: ImapSession, uids: readonly number[]): Promise<MailDate[]> {
  return (await imap.dates(uids)).sort(newestFirst)
}
