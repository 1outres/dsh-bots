import type { drive_v3 } from "@googleapis/drive"
import type { DriveAccess } from "./access"
import { DRIVE_FILE_FIELDS, LIST_FILE_FIELDS } from "./facts"

export interface FileListRequest {
  readonly query: string
  readonly pageSize: number
  readonly pageToken?: string
  readonly corpora?: "user" | "allDrives"
  readonly orderBy?: string
}

export interface FilePage {
  readonly files: readonly drive_v3.Schema$File[]
  readonly nextPageToken?: string
}

export async function fileOf(
  access: DriveAccess,
  fileId: string,
  signal: AbortSignal,
  withPermissions = false,
): Promise<drive_v3.Schema$File> {
  const response = await access.drive.files.get(
    {
      fileId,
      supportsAllDrives: true,
      fields: withPermissions ? `${DRIVE_FILE_FIELDS},permissions` : DRIVE_FILE_FIELDS,
    },
    { signal },
  )
  return response.data
}

export async function findFiles(
  access: DriveAccess,
  request: FileListRequest,
  signal: AbortSignal,
): Promise<FilePage> {
  const corpora = request.corpora ?? "user"
  const response = await access.drive.files.list(
    {
      q: request.query,
      pageSize: request.pageSize,
      supportsAllDrives: true,
      corpora,
      ...(corpora === "allDrives" ? { includeItemsFromAllDrives: true } : {}),
      ...(request.pageToken === undefined ? {} : { pageToken: request.pageToken }),
      ...(request.orderBy === undefined ? {} : { orderBy: request.orderBy }),
      fields: `files(${LIST_FILE_FIELDS}),nextPageToken`,
    },
    { signal },
  )
  const files = response.data.files ?? []
  const nextPageToken = response.data.nextPageToken
  return {
    files,
    ...(typeof nextPageToken !== "string" || nextPageToken === "" ? {} : { nextPageToken }),
  }
}

export async function updateFile(
  access: DriveAccess,
  fileId: string,
  body: drive_v3.Schema$File,
  options: { readonly addParents?: readonly string[]; readonly removeParents?: readonly string[] },
  signal: AbortSignal,
): Promise<drive_v3.Schema$File> {
  const response = await access.drive.files.update(
    {
      fileId,
      supportsAllDrives: true,
      fields: DRIVE_FILE_FIELDS,
      requestBody: body,
      ...(options.addParents === undefined ? {} : { addParents: options.addParents.join(",") }),
      ...(options.removeParents === undefined
        ? {}
        : { removeParents: options.removeParents.join(",") }),
    },
    { signal },
  )
  return response.data
}

export interface MoveTarget {
  readonly facts: {
    readonly id: string
    readonly name: string
    readonly parents: readonly string[] | undefined
  }
  readonly path: string
}

export async function moveFile(
  access: DriveAccess,
  file: MoveTarget,
  folder: MoveTarget,
  signal: AbortSignal,
): Promise<drive_v3.Schema$File> {
  const parents = file.facts.parents
  if (parents === undefined) {
    throw new Error(
      `Google Drive did not give the folder of "${file.facts.name}", so it cannot be moved`,
    )
  }
  if (parents.includes(folder.facts.id)) {
    throw new Error(`"${file.facts.name}" is already in ${folder.path}`)
  }
  return updateFile(
    access,
    file.facts.id,
    {},
    { addParents: [folder.facts.id], removeParents: [...parents] },
    signal,
  )
}
