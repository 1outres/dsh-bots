import type { ConnectorJson, ConnectorPreviewField } from "@loutres/dsh-bot-core"
import { oneLine } from "../../../../mail/index"
import type { DriveTarget } from "../guard"
import { sharedReasonOf } from "../visibility"

export interface SnapshotPermission {
  readonly id: string
  readonly type: string
  readonly role: string
  readonly who: string
}

export interface SnapshotFile {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly owner: string
  readonly visibility: "private" | "shared"
  readonly reason?: string
  readonly version: string
  readonly path: string
  readonly size?: number
}

export interface SnapshotContent {
  readonly path: string
  readonly size: number
}

export interface SnapshotFolder {
  readonly id: string
  readonly name: string
  readonly path: string
}

export interface DriveSnapshot {
  readonly file: SnapshotFile
  readonly permissions: readonly SnapshotPermission[]
  readonly content?: SnapshotContent
  readonly folder?: SnapshotFolder
}

export function snapshotOf(target: DriveTarget): DriveSnapshot {
  const { facts } = target
  return {
    file: {
      id: facts.id,
      name: facts.name,
      mimeType: facts.mimeType,
      owner: facts.owner,
      visibility: facts.visibility,
      ...(facts.visibility === "shared" ? { reason: sharedReasonOf(facts) } : {}),
      version: facts.version,
      path: target.path,
      ...(facts.size === undefined ? {} : { size: facts.size }),
    },
    permissions: (facts.permissions ?? []).map((permission) => ({
      id: permission.id,
      type: permission.type,
      role: permission.role,
      who:
        permission.emailAddress ??
        permission.domain ??
        (permission.type === "anyone" ? "anyone with the link" : permission.type),
    })),
  }
}

function recordOf(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`the action has no ${what}`)
  }
  return value as Readonly<Record<string, unknown>>
}

function textOf(record: Readonly<Record<string, unknown>>, key: string, what: string): string {
  const value = record[key]
  if (typeof value !== "string" || value === "") {
    throw new Error(`the action's snapshot has no ${what}`)
  }
  return value
}

function optionalTextOf(
  record: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): string | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value === "") {
    throw new Error(`the action's snapshot has no ${what}`)
  }
  return value
}

function sizeOf(record: Readonly<Record<string, unknown>>, key: string, what: string): number {
  const value = record[key]
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`the action's snapshot has no ${what}`)
  }
  return value
}

function optionalSizeOf(
  record: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): number | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  return sizeOf(record, key, what)
}

function visibilityOfValue(record: Readonly<Record<string, unknown>>): "private" | "shared" {
  const value = record.visibility
  if (value === "private" || value === "shared") return value
  throw new Error("the action's snapshot has no visibility of the file")
}

function fileOfValue(value: unknown): SnapshotFile {
  const record = recordOf(value, "snapshot of its file")
  const size = optionalSizeOf(record, "size", "size of the file")
  const reason = optionalTextOf(record, "reason", "reason of the file")
  return {
    id: textOf(record, "id", "id of the file"),
    name: textOf(record, "name", "name of the file"),
    mimeType: textOf(record, "mimeType", "type of the file"),
    owner: textOf(record, "owner", "owner of the file"),
    visibility: visibilityOfValue(record),
    ...(reason === undefined ? {} : { reason }),
    version: textOf(record, "version", "version of the file"),
    path: textOf(record, "path", "place of the file"),
    ...(size === undefined ? {} : { size }),
  }
}

function permissionOfValue(value: unknown): SnapshotPermission {
  const record = recordOf(value, "permission of its file")
  return {
    id: textOf(record, "id", "id of a permission"),
    type: textOf(record, "type", "type of a permission"),
    role: textOf(record, "role", "role of a permission"),
    who: textOf(record, "who", "person of a permission"),
  }
}

function contentOfValue(value: unknown): SnapshotContent {
  const record = recordOf(value, "source file of the change")
  return {
    path: textOf(record, "path", "place of the source file"),
    size: sizeOf(record, "size", "size of the source file"),
  }
}

function folderOfValue(value: unknown): SnapshotFolder {
  const record = recordOf(value, "folder of the change")
  return {
    id: textOf(record, "id", "id of the folder"),
    name: textOf(record, "name", "name of the folder"),
    path: textOf(record, "path", "place of the folder"),
  }
}

export function snapshotOfAction(snapshot: ConnectorJson | undefined): DriveSnapshot {
  const value: unknown = snapshot === undefined ? undefined : JSON.parse(JSON.stringify(snapshot))
  const record = recordOf(value, "snapshot of its file")
  const permissions = record.permissions
  if (!Array.isArray(permissions)) {
    throw new Error("the action's snapshot has no permissions of the file")
  }
  const content = record.content === undefined ? undefined : contentOfValue(record.content)
  const folder = record.folder === undefined ? undefined : folderOfValue(record.folder)
  return {
    file: fileOfValue(record.file),
    permissions: permissions.map((entry) => permissionOfValue(entry)),
    ...(content === undefined ? {} : { content }),
    ...(folder === undefined ? {} : { folder }),
  }
}

export function fileFields(file: SnapshotFile): ConnectorPreviewField[] {
  return [
    { label: "File", value: `${oneLine(file.name)} (${file.id})` },
    { label: "In", value: file.path },
    { label: "Owner", value: oneLine(file.owner) },
    {
      label: "Who can see it",
      value:
        file.visibility === "private"
          ? "only this account"
          : `other people (${file.reason ?? "shared"})`,
    },
  ]
}

export function contentField(
  content: SnapshotContent | undefined,
  path: string,
): ConnectorPreviewField {
  return {
    label: "New content from",
    value: content === undefined ? path : `${content.path} (${content.size} bytes)`,
  }
}

export function folderField(
  folder: SnapshotFolder | undefined,
  folderId: string,
): ConnectorPreviewField {
  return {
    label: "Into",
    value: folder === undefined ? folderId : `${folder.path} (${folder.id})`,
  }
}

export function permissionOf(
  snapshot: DriveSnapshot,
  permissionId: string,
): SnapshotPermission | undefined {
  return snapshot.permissions.find((permission) => permission.id === permissionId)
}
