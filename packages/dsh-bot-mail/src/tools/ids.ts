import type { ImapSession, OpenedFolder } from "../imap/contract"

export interface MessageRef {
  readonly folder: string
  readonly uidValidity: number
  readonly uid: number
}

const POSITIVE = /^[1-9][0-9]*$/

export function formatMessageId(ref: MessageRef): string {
  return `${ref.folder}:${ref.uidValidity}:${ref.uid}`
}

export function parseMessageId(id: string): MessageRef {
  const parts = id.split(":")
  const uid = parts.pop()
  const uidValidity = parts.pop()
  const folder = parts.join(":")
  if (
    folder === "" ||
    uid === undefined ||
    uidValidity === undefined ||
    !POSITIVE.test(uid) ||
    !POSITIVE.test(uidValidity)
  ) {
    throw new Error(`${id} is not a message id: it looks like <folder>:<UIDVALIDITY>:<UID>`)
  }
  return { folder, uidValidity: Number(uidValidity), uid: Number(uid) }
}

export function staleness(ref: MessageRef, folder: OpenedFolder): string | undefined {
  if (folder.uidValidity === ref.uidValidity) return undefined
  return `message id ${formatMessageId(ref)} is stale: ${ref.folder} changed since it was found, so search again`
}

export async function openRef(
  imap: ImapSession,
  ref: MessageRef,
  mode: "read" | "write",
): Promise<OpenedFolder> {
  const folder = await imap.open(ref.folder, mode)
  const stale = staleness(ref, folder)
  if (stale !== undefined) throw new Error(stale)
  return folder
}

export function byFolder(ids: readonly string[]): MessageRef[][] {
  if (ids.length === 0 || ids.length > 100) throw new Error("message_ids must list 1 to 100 ids")
  const groups = new Map<string, MessageRef[]>()
  for (const id of ids) {
    const ref = parseMessageId(id)
    const key = `${ref.folder}:${ref.uidValidity}`
    groups.set(key, [...(groups.get(key) ?? []), ref])
  }
  return [...groups.values()]
}
