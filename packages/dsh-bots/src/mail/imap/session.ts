import { ImapFlow, type SearchObject } from "imapflow"
import manifest from "../../../package.json" with { type: "json" }
import { type MailboxAccess, MailServerError } from "../access/mailbox"
import { connectionProblem, pinnedTls } from "../access/pin"
import type {
  Appended,
  FetchedMessage,
  FolderInfo,
  ImapSession,
  MailSearch,
  OpenedFolder,
} from "./contract"

export const IMAP_CLIENT = {
  name: "dsh-bots",
  version: manifest.version,
  vendor: "1outres",
  "support-url": "https://github.com/1outres/dsh-bots",
} as const

const TIMEOUT_MS = 60_000

function rangeOf(uids: readonly number[]): string {
  if (uids.length === 0) throw new Error("no message was given")
  for (const uid of uids) {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error(`${uid} is not a message UID`)
  }
  return uids.join(",")
}

function searchOf(query: MailSearch): SearchObject {
  const search: SearchObject = {}
  if (query.from !== undefined) search.from = query.from
  if (query.to !== undefined) search.to = query.to
  if (query.subject !== undefined) search.subject = query.subject
  if (query.body !== undefined) search.body = query.body
  if (query.text !== undefined) search.text = query.text
  if (query.since !== undefined) search.since = new Date(query.since)
  if (query.before !== undefined) search.before = new Date(query.before)
  if (query.unread !== undefined) search.seen = !query.unread
  if (query.starred !== undefined) search.flagged = query.starred
  if (query.uids !== undefined) search.uid = `${query.uids.from}:${query.uids.to ?? "*"}`
  const headers = (query.anyHeader ?? []).map((match) => ({
    header: { [match.name.toLowerCase()]: match.value },
  }))
  if (headers.length === 1) Object.assign(search, headers[0])
  if (headers.length > 1) search.or = headers
  return Object.keys(search).length === 0 ? { all: true } : search
}

function missingPart(name: string): MailServerError {
  return new MailServerError("server", `the mail server did not send the ${name} of a message`)
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw missingPart(name)
  return value
}

function failed(operation: string): MailServerError {
  return new MailServerError("server", `the mail server did not ${operation}`)
}

async function attempt<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof MailServerError) throw error
    const response = (error as { responseText?: unknown } | null)?.responseText
    throw new MailServerError(
      "server",
      typeof response === "string" && response !== ""
        ? `the mail server answered: ${response}`
        : error instanceof Error
          ? error.message
          : String(error),
    )
  }
}

function sessionOf(client: ImapFlow): ImapSession {
  let opened: OpenedFolder | undefined
  const current = () => {
    if (opened === undefined) throw new Error("no folder is open")
    return opened
  }
  const fetched = (
    message: {
      uid?: number
      flags?: Set<string>
      internalDate?: Date | string
      size?: number
      headers?: Buffer
      source?: Buffer
    },
    part: "headers" | "source",
  ): FetchedMessage => {
    const raw = required(part === "source" ? message.source : message.headers, part)
    const date = new Date(required(message.internalDate, "INTERNALDATE")).getTime()
    if (Number.isNaN(date)) throw missingPart("INTERNALDATE")
    return {
      uid: required(message.uid, "UID"),
      flags: [...required(message.flags, "FLAGS")],
      internalDate: date,
      size: required(message.size, "RFC822.SIZE"),
      raw: new Uint8Array(raw),
    }
  }
  const canDeleteOne = () => client.capabilities.has("UIDPLUS")
  return {
    canDeleteOne,
    folders: () =>
      attempt(async () =>
        (await client.list()).map(
          (entry): FolderInfo => ({
            path: entry.path,
            delimiter: entry.delimiter,
            attributes: [...entry.flags],
            selectable: !entry.flags.has("\\Noselect"),
          }),
        ),
      ),
    open: (path, mode) =>
      attempt(async () => {
        opened = undefined
        const mailbox = await client.mailboxOpen(path, { readOnly: mode === "read" })
        const uidValidity = Number(mailbox.uidValidity)
        if (!Number.isSafeInteger(uidValidity) || !Number.isSafeInteger(mailbox.uidNext)) {
          throw new MailServerError(
            "server",
            `the mail server did not send UIDVALIDITY and UIDNEXT of ${path}`,
          )
        }
        opened = {
          path: mailbox.path,
          uidValidity,
          uidNext: mailbox.uidNext,
          exists: mailbox.exists,
        }
        return opened
      }),
    search: (query) =>
      attempt(async () => {
        current()
        const found = await client.search(searchOf(query), { uid: true })
        if (found === false || found === undefined) throw failed("search")
        return [...found].sort((a, b) => a - b)
      }),
    headers: (uids) =>
      attempt(async () => {
        current()
        if (uids.length === 0) return []
        const messages = await client.fetchAll(
          rangeOf(uids),
          { uid: true, flags: true, internalDate: true, size: true, headers: true },
          { uid: true },
        )
        return messages.map((message) => fetched(message, "headers")).sort((a, b) => a.uid - b.uid)
      }),
    dates: (uids) =>
      attempt(async () => {
        current()
        if (uids.length === 0) return []
        const messages = await client.fetchAll(
          rangeOf(uids),
          { uid: true, internalDate: true },
          { uid: true },
        )
        return messages.map((message) => {
          const internalDate = new Date(required(message.internalDate, "INTERNALDATE")).getTime()
          if (Number.isNaN(internalDate)) throw missingPart("INTERNALDATE")
          return { uid: required(message.uid, "UID"), internalDate }
        })
      }),
    source: (uid, maxBytes) =>
      attempt(async () => {
        current()
        const sized = await client.fetchOne(
          rangeOf([uid]),
          { uid: true, size: true },
          { uid: true },
        )
        if (sized === false || sized.uid !== uid) return undefined
        const size = required(sized.size, "RFC822.SIZE")
        if (size > maxBytes) {
          throw new MailServerError(
            "server",
            `message ${uid} is larger than ${maxBytes} bytes (${size}), so it was not read`,
          )
        }
        const message = await client.fetchOne(
          rangeOf([uid]),
          { uid: true, flags: true, internalDate: true, size: true, source: true },
          { uid: true },
        )
        return message === false || message.uid !== uid ? undefined : fetched(message, "source")
      }),
    addFlags: (uids, flags) =>
      attempt(async () => {
        current()
        if (!(await client.messageFlagsAdd(rangeOf(uids), [...flags], { uid: true }))) {
          throw failed("change the flags")
        }
      }),
    removeFlags: (uids, flags) =>
      attempt(async () => {
        current()
        if (!(await client.messageFlagsRemove(rangeOf(uids), [...flags], { uid: true }))) {
          throw failed("change the flags")
        }
      }),
    copy: (uids, destination) =>
      attempt(async () => {
        current()
        if (!(await client.messageCopy(rangeOf(uids), destination, { uid: true }))) {
          throw failed(`copy to ${destination}`)
        }
      }),
    move: (uids, destination) =>
      attempt(async () => {
        current()
        if (!(await client.messageMove(rangeOf(uids), destination, { uid: true }))) {
          throw failed(`move to ${destination}`)
        }
      }),
    expunge: (uids) =>
      attempt(async () => {
        current()
        if (!canDeleteOne()) {
          throw new MailServerError(
            "server",
            "the mail server has no UIDPLUS, so it cannot delete one message without the others",
          )
        }
        if (!(await client.messageDelete(rangeOf(uids), { uid: true }))) throw failed("delete")
      }),
    append: (path, raw, flags) =>
      attempt(async (): Promise<Appended> => {
        const result = await client.append(path, Buffer.from(raw), [...flags])
        if (result === false) throw failed(`save in ${path}`)
        return {
          ...(result.uidValidity === undefined ? {} : { uidValidity: Number(result.uidValidity) }),
          ...(result.uid === undefined ? {} : { uid: result.uid }),
        }
      }),
    create: (path) =>
      attempt(async () => {
        const result = await client.mailboxCreate(path)
        if (!result.created) throw new MailServerError("server", `${path} exists already`)
      }),
    rename: (from, to) =>
      attempt(async () => {
        await client.mailboxRename(from, to)
      }),
    delete: (path) =>
      attempt(async () => {
        await client.mailboxDelete(path)
      }),
    close: async () => {
      try {
        await client.logout()
      } catch {
        client.close()
      }
    },
  }
}

export async function openImap(mailbox: MailboxAccess, signal: AbortSignal): Promise<ImapSession> {
  signal.throwIfAborted()
  const server = mailbox.imap
  const client = new ImapFlow({
    host: server.host,
    port: server.port,
    secure: server.tls === "implicit",
    ...(server.tls === "starttls" ? { doSTARTTLS: true } : {}),
    tls: pinnedTls(server.certificate),
    auth: { user: mailbox.username, pass: mailbox.password },
    clientInfo: { ...IMAP_CLIENT },
    logger: false,
    disableCompression: true,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })
  client.on("error", () => {})
  const abort = () => client.close()
  signal.addEventListener("abort", abort, { once: true })
  try {
    await client.connect()
  } catch (error) {
    signal.removeEventListener("abort", abort)
    client.close()
    if ((error as { authenticationFailed?: unknown } | null)?.authenticationFailed === true) {
      throw new MailServerError("login", "the mail server refused the login")
    }
    throw connectionProblem(error)
  }
  const session = sessionOf(client)
  return {
    ...session,
    close: async () => {
      signal.removeEventListener("abort", abort)
      await session.close()
    },
  }
}

export async function withImap<T>(
  mailbox: MailboxAccess,
  signal: AbortSignal,
  work: (imap: ImapSession) => Promise<T>,
): Promise<T> {
  const imap = await openImap(mailbox, signal)
  try {
    return await work(imap)
  } finally {
    await imap.close()
  }
}
