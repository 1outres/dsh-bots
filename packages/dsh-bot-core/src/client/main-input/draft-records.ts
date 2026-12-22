import { createPersistentValue } from "../persistent-value"

export interface StoredDraftAttachment {
  readonly key: string
  readonly name: string
  readonly mediaType: string
  readonly bytes: number
  readonly attachmentId?: string
}

export interface DraftRecord {
  readonly requestId: string
  readonly text?: string
  readonly attachments: readonly StoredDraftAttachment[]
}

export type DraftRecords = Readonly<Record<string, DraftRecord>>

export interface DraftRecordStore {
  recordOf(botId: string): DraftRecord | undefined
  save(botId: string, record: DraftRecord | undefined): void
}

function parseAttachment(stored: unknown): StoredDraftAttachment {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    throw new Error("an attachment must be an object")
  }
  const value = stored as Record<string, unknown>
  if (
    typeof value.key !== "string" ||
    typeof value.name !== "string" ||
    typeof value.mediaType !== "string" ||
    typeof value.bytes !== "number" ||
    !Number.isFinite(value.bytes)
  ) {
    throw new Error("an attachment has an invalid shape")
  }
  if (value.attachmentId !== undefined && typeof value.attachmentId !== "string") {
    throw new Error("an attachment id must be a string")
  }
  return {
    key: value.key,
    name: value.name,
    mediaType: value.mediaType,
    bytes: value.bytes,
    ...(value.attachmentId === undefined ? {} : { attachmentId: value.attachmentId }),
  }
}

function parseRecord(stored: unknown): DraftRecord {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    throw new Error("a draft record must be an object")
  }
  const value = stored as Record<string, unknown>
  if (typeof value.requestId !== "string" || !Array.isArray(value.attachments)) {
    throw new Error("a draft record needs a request id and attachments")
  }
  if (value.text !== undefined && typeof value.text !== "string") {
    throw new Error("a draft text must be a string")
  }
  return {
    requestId: value.requestId,
    ...(value.text === undefined ? {} : { text: value.text }),
    attachments: value.attachments.map(parseAttachment),
  }
}

export function parseDraftRecords(stored: unknown): DraftRecords {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    throw new Error("expected draft records by bot id")
  }
  return Object.fromEntries(
    Object.entries(stored).map(([botId, record]) => [botId, parseRecord(record)]),
  )
}

export function withDraftRecord(
  records: DraftRecords,
  botId: string,
  record: DraftRecord | undefined,
): DraftRecords {
  const { [botId]: _previous, ...others } = records
  return record === undefined ? others : { ...others, [botId]: record }
}

export function createDraftRecordStore(key: string): DraftRecordStore {
  const records = createPersistentValue<DraftRecords>({
    key,
    parse: parseDraftRecords,
    initial: {},
  })
  return {
    recordOf: (botId) => records.getSnapshot()[botId],
    save: (botId, record) => records.set(withDraftRecord(records.getSnapshot(), botId, record)),
  }
}
