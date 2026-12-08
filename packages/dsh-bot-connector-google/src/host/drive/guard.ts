import { oneLine } from "@1outres/dsh-bot-mail"
import type { drive_v3 } from "@googleapis/drive"
import type { DriveAccess } from "./access"
import { type DriveFileFacts, factsOf } from "./facts"
import { fileOf } from "./files"
import { pathOf } from "./paths"
import { rootIdOf } from "./roots"
import { sharedReasonOf } from "./visibility"

export interface DriveTarget {
  readonly file: drive_v3.Schema$File
  readonly facts: DriveFileFacts
  readonly path: string
  readonly rootId: string
}

export async function targetOf(
  access: DriveAccess,
  fileId: string,
  signal: AbortSignal,
  withPermissions = false,
): Promise<DriveTarget> {
  const rootId = await rootIdOf(access.drive, signal)
  const file = await fileOf(access, fileId, signal, withPermissions)
  return {
    file,
    facts: factsOf(file, rootId),
    path: await pathOf(access.drive, file, rootId, signal),
    rootId,
  }
}

export function requirePrivate(target: DriveTarget, askTool: string): void {
  if (target.facts.visibility === "private") return
  throw new Error(
    `"${oneLine(target.facts.name)}" is not private to this account: ${sharedReasonOf(target.facts)}. Use ${askTool} instead, which asks the user first`,
  )
}

export async function privateTargetOf(
  access: DriveAccess,
  fileId: string,
  askTool: string,
  signal: AbortSignal,
): Promise<DriveTarget> {
  const target = await targetOf(access, fileId, signal)
  requirePrivate(target, askTool)
  return target
}

export async function privateFolderOf(
  access: DriveAccess,
  folderId: string,
  signal: AbortSignal,
): Promise<DriveTarget> {
  const target = await targetOf(access, folderId, signal)
  if (target.facts.kind !== "folder") {
    throw new Error(`"${oneLine(target.facts.name)}" is not a folder`)
  }
  if (target.facts.visibility === "private") return target
  throw new Error(
    `the folder "${oneLine(target.facts.name)}" is not private to this account: ${sharedReasonOf(target.facts)}. Make the folder in My Drive and move it with gdrive_move_file, which asks the user first`,
  )
}
