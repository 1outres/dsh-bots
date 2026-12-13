import type { drive_v3 } from "@googleapis/drive"

export const ROOT_ALIAS = "root"

export type DriveRootKind = "my-drive" | "shared-drive" | "other"

export async function rootIdOf(drive: drive_v3.Drive, signal: AbortSignal): Promise<string> {
  const response = await drive.files.get(
    { fileId: ROOT_ALIAS, supportsAllDrives: true, fields: "id" },
    { signal },
  )
  const id = response.data.id
  if (typeof id !== "string" || id === "") {
    throw new Error("Google Drive gave no id of the root folder of My Drive")
  }
  return id
}

export function rootKindOf(
  file: { readonly id?: string | null; readonly driveId?: string | null },
  rootId: string,
): DriveRootKind {
  if (file.id === rootId) return "my-drive"
  if (typeof file.driveId === "string" && file.driveId !== "" && file.id === file.driveId) {
    return "shared-drive"
  }
  return "other"
}

export function parentsOf(file: drive_v3.Schema$File, root: DriveRootKind): readonly string[] {
  if (Array.isArray(file.parents)) return [...file.parents]
  if (root !== "other") return []
  throw new Error("Google Drive gave no parents of the file")
}
