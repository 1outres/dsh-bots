import type { drive_v3 } from "@googleapis/drive"
import { oneLine } from "../../../mail/index"
import { googleStatus } from "../google"
import { requiredText } from "./facts"
import { parentsOf, rootKindOf } from "./roots"

const MAX_DEPTH = 10

export const MY_DRIVE = "My Drive"

export const SHARED_WITH_ME = "Shared with me"

async function parentOf(
  drive: drive_v3.Drive,
  fileId: string,
  signal: AbortSignal,
): Promise<drive_v3.Schema$File | undefined> {
  try {
    const response = await drive.files.get(
      { fileId, supportsAllDrives: true, fields: "id,name,parents,driveId" },
      { signal },
    )
    return response.data
  } catch (error) {
    if (googleStatus(error) === 404) return undefined
    throw error
  }
}

export async function pathOf(
  drive: drive_v3.Drive,
  file: drive_v3.Schema$File,
  rootId: string,
  signal: AbortSignal,
): Promise<string> {
  const name = oneLine(requiredText(file.name, "name"))
  const root = rootKindOf(file, rootId)
  if (root === "my-drive") return MY_DRIVE
  if (root === "shared-drive") return name
  const names = [name]
  const sharedWithMe = () => `/${[SHARED_WITH_ME, ...names].join("/")}`
  let parents = parentsOf(file, root)
  if (parents === undefined) return sharedWithMe()
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const parentId = parents[0]
    if (parentId === undefined) break
    const parent = await parentOf(drive, parentId, signal)
    if (parent === undefined) return sharedWithMe()
    const parentRoot = rootKindOf(parent, rootId)
    const parentName = oneLine(requiredText(parent.name, "name"))
    if (parentRoot === "my-drive") return `/${[MY_DRIVE, ...names].join("/")}`
    if (parentRoot === "shared-drive") return `/${[parentName, ...names].join("/")}`
    names.unshift(parentName)
    parents = parentsOf(parent, parentRoot)
    if (parents === undefined) return sharedWithMe()
  }
  return `/…/${names.join("/")}`
}
