import type { drive_v3 } from "@googleapis/drive"
import { oneLine } from "../../../mail/index"
import { type DriveKind, KIND_NAMES, kindOf } from "./formats"
import { type DriveRootKind, parentsOf, rootKindOf } from "./roots"
import { type DriveVisibility, sharedReasonOf, visibilityOf } from "./visibility"

export const DRIVE_FILE_FIELDS = [
  "id",
  "name",
  "mimeType",
  "size",
  "createdTime",
  "modifiedTime",
  "owners",
  "lastModifyingUser",
  "parents",
  "driveId",
  "ownedByMe",
  "shared",
  "version",
  "webViewLink",
  "trashed",
  "capabilities",
].join(",")

export const LIST_FILE_FIELDS = [
  "id",
  "name",
  "mimeType",
  "size",
  "modifiedTime",
  "owners",
  "ownedByMe",
  "shared",
  "driveId",
].join(",")

export interface DriveCapabilities {
  readonly canEdit: boolean
  readonly canShare: boolean
  readonly canRename: boolean
  readonly canTrash: boolean
}

export interface DrivePermission {
  readonly id: string
  readonly type: string
  readonly role: string
  readonly emailAddress?: string
  readonly domain?: string
  readonly displayName?: string
}

export interface DriveEntry {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly kind: DriveKind
  readonly size?: number
  readonly modifiedTime: string
  readonly owner: string
  readonly visibility: DriveVisibility
}

export interface DriveFileFacts extends DriveEntry {
  readonly ownedByMe?: boolean | null
  readonly shared?: boolean | null
  readonly root: DriveRootKind
  readonly createdTime: string
  readonly lastModifyingUser?: string
  readonly parents: readonly string[] | undefined
  readonly driveId?: string
  readonly version: string
  readonly webViewLink?: string
  readonly trashed: boolean
  readonly capabilities: DriveCapabilities
  readonly permissions?: readonly DrivePermission[]
}

export function requiredText(value: string | null | undefined, what: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Google Drive gave no ${what} of the file`)
  }
  return value
}

function optionalText(value: string | null | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined
}

function sizeOf(file: drive_v3.Schema$File): number | undefined {
  const size = file.size
  if (size === undefined || size === null || size === "") return undefined
  const bytes = Number(size)
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new Error(`Google Drive gave the size "${size}" of the file, which is not a number`)
  }
  return bytes
}

function permissionsOf(
  permissions: readonly drive_v3.Schema$Permission[],
): readonly DrivePermission[] {
  return permissions.map((permission) => {
    const emailAddress = optionalText(permission.emailAddress)
    const domain = optionalText(permission.domain)
    const displayName = optionalText(permission.displayName)
    return {
      id: requiredText(permission.id, "id of a permission"),
      type: requiredText(permission.type, "type of a permission"),
      role: requiredText(permission.role, "role of a permission"),
      ...(emailAddress === undefined ? {} : { emailAddress }),
      ...(domain === undefined ? {} : { domain }),
      ...(displayName === undefined ? {} : { displayName }),
    }
  })
}

export function entryOf(file: drive_v3.Schema$File): DriveEntry {
  const mimeType = requiredText(file.mimeType, "type")
  const size = sizeOf(file)
  return {
    id: requiredText(file.id, "id"),
    name: requiredText(file.name, "name"),
    mimeType,
    kind: kindOf(mimeType),
    ...(size === undefined ? {} : { size }),
    modifiedTime: requiredText(file.modifiedTime, "time of the last change"),
    owner: requiredText(file.owners?.[0]?.emailAddress, "owner"),
    visibility: visibilityOf(file),
  }
}

export function factsOf(file: drive_v3.Schema$File, rootId: string): DriveFileFacts {
  const root = rootKindOf(file, rootId)
  const lastModifyingUser = optionalText(file.lastModifyingUser?.emailAddress)
  const driveId = optionalText(file.driveId)
  const webViewLink = optionalText(file.webViewLink)
  const permissions = file.permissions
  return {
    ...entryOf(file),
    ownedByMe: file.ownedByMe,
    shared: file.shared,
    root,
    createdTime: requiredText(file.createdTime, "time it was made"),
    ...(lastModifyingUser === undefined ? {} : { lastModifyingUser }),
    parents: parentsOf(file, root),
    ...(driveId === undefined ? {} : { driveId }),
    version: requiredText(file.version, "version"),
    ...(webViewLink === undefined ? {} : { webViewLink }),
    trashed: file.trashed === true,
    capabilities: {
      canEdit: file.capabilities?.canEdit === true,
      canShare: file.capabilities?.canShare === true,
      canRename: file.capabilities?.canRename === true,
      canTrash: file.capabilities?.canTrash === true,
    },
    ...(permissions === undefined ? {} : { permissions: permissionsOf(permissions) }),
  }
}

export function entryLine(entry: DriveEntry): string {
  const size = entry.size === undefined ? "" : `, ${entry.size} bytes`
  return `- ${entry.id}: ${oneLine(entry.name)} (${KIND_NAMES[entry.kind]}${size}, ${entry.visibility}, changed ${entry.modifiedTime}, owner ${oneLine(entry.owner)})`
}

export interface DriveFactsText {
  readonly facts: DriveFileFacts
  readonly path: string
}

export function factsLines(target: DriveFactsText): string[] {
  const { facts, path } = target
  return [
    `- id: ${facts.id}`,
    `- Name: ${oneLine(facts.name)}`,
    `- Type: ${facts.mimeType} (${KIND_NAMES[facts.kind]})`,
    ...(facts.size === undefined ? [] : [`- Size: ${facts.size} bytes`]),
    `- Created: ${facts.createdTime}`,
    `- Changed: ${facts.modifiedTime}`,
    `- Owner: ${oneLine(facts.owner)}`,
    ...(facts.lastModifyingUser === undefined
      ? []
      : [`- Last changed by: ${oneLine(facts.lastModifyingUser)}`]),
    `- Location: ${path}`,
    `- Visibility: ${facts.visibility}${
      facts.visibility === "shared" ? ` (${sharedReasonOf(facts)})` : ""
    }`,
    `- Can edit: ${facts.capabilities.canEdit ? "yes" : "no"}, can share: ${
      facts.capabilities.canShare ? "yes" : "no"
    }, can trash: ${facts.capabilities.canTrash ? "yes" : "no"}`,
    `- Version: ${facts.version}`,
    ...(facts.trashed ? ["- In the trash: yes"] : []),
    ...(facts.webViewLink === undefined ? [] : [`- Link: ${facts.webViewLink}`]),
  ]
}

export function permissionLine(permission: DrivePermission): string {
  const who =
    permission.emailAddress ??
    permission.domain ??
    (permission.type === "anyone" ? "anyone with the link" : permission.type)
  return `- ${permission.id}: ${oneLine(who)} (${permission.type}, ${permission.role})`
}
