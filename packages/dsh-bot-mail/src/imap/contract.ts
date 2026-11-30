export type MailFlag = "\\Seen" | "\\Flagged" | "\\Draft" | "\\Answered"

export interface FolderInfo {
  readonly path: string
  readonly delimiter: string
  readonly attributes: readonly string[]
  readonly selectable: boolean
}

export interface OpenedFolder {
  readonly path: string
  readonly uidValidity: number
  readonly uidNext: number
  readonly exists: number
}

export interface HeaderMatch {
  readonly name: string
  readonly value: string
}

export interface MailSearch {
  readonly from?: string
  readonly to?: string
  readonly subject?: string
  readonly body?: string
  readonly text?: string
  readonly since?: number
  readonly before?: number
  readonly unread?: boolean
  readonly starred?: boolean
  readonly uids?: { readonly from: number; readonly to?: number }
  readonly anyHeader?: readonly HeaderMatch[]
}

export interface FetchedMessage {
  readonly uid: number
  readonly flags: readonly string[]
  readonly internalDate: number
  readonly size: number
  readonly raw: Uint8Array
}

export interface MailDate {
  readonly uid: number
  readonly internalDate: number
}

export interface Appended {
  readonly uidValidity?: number
  readonly uid?: number
}

export interface ImapSession {
  canDeleteOne(): boolean
  folders(): Promise<FolderInfo[]>
  open(path: string, mode: "read" | "write"): Promise<OpenedFolder>
  search(query: MailSearch): Promise<number[]>
  headers(uids: readonly number[]): Promise<FetchedMessage[]>
  dates(uids: readonly number[]): Promise<MailDate[]>
  source(uid: number, maxBytes: number): Promise<FetchedMessage | undefined>
  addFlags(uids: readonly number[], flags: readonly MailFlag[]): Promise<void>
  removeFlags(uids: readonly number[], flags: readonly MailFlag[]): Promise<void>
  copy(uids: readonly number[], destination: string): Promise<void>
  move(uids: readonly number[], destination: string): Promise<void>
  expunge(uids: readonly number[]): Promise<void>
  append(path: string, raw: Uint8Array, flags: readonly MailFlag[]): Promise<Appended>
  create(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  delete(path: string): Promise<void>
  close(): Promise<void>
}
