import type { drive_v3 } from "@googleapis/drive"
import type { BotConnectorRun } from "@loutres/dsh-bot-core"
import { oneLine, workspacePath } from "../../../../mail/index"
import type { DriveAccess } from "../access"
import { updateFile } from "../files"
import { googleNameOf, isGoogleFormat } from "../formats"
import type { DriveTarget } from "../guard"
import type { DriveLimits } from "../limits"
import { nameOf } from "./kit"

export interface ChangeArguments {
  readonly path?: string
  readonly name?: string
}

export interface SourceData {
  readonly path: string
  readonly data: Uint8Array
}

export interface SourceFile {
  readonly path: string
  readonly size: number
}

export async function readSourceOf(
  run: BotConnectorRun,
  path: string,
  limits: DriveLimits,
): Promise<SourceData> {
  const absolute = workspacePath(run.files, path)
  if (absolute.endsWith("/")) throw new Error(`${path} is not a file path`)
  const data = await run.files.readFile(absolute, {
    maxBytes: limits.maxUploadBytes,
    signal: run.signal,
  })
  return { path: absolute, data }
}

export async function sourceOf(
  run: BotConnectorRun,
  path: string,
  limits: DriveLimits,
): Promise<SourceFile> {
  const source = await readSourceOf(run, path, limits)
  return { path: source.path, size: source.data.byteLength }
}

export async function changeFile(
  access: DriveAccess,
  run: BotConnectorRun,
  target: DriveTarget,
  args: ChangeArguments,
  limits: DriveLimits,
): Promise<drive_v3.Schema$File> {
  if (args.path === undefined && args.name === undefined) {
    throw new Error("give path, name, or both")
  }
  const newName = args.name === undefined ? undefined : nameOf(args.name, "the new name")
  const name = oneLine(target.facts.name)
  if (args.path !== undefined && isGoogleFormat(target.facts.mimeType)) {
    throw new Error(
      `${name} is ${googleNameOf(target.facts.mimeType)}; Google Drive cannot change the content of this format here, because a new upload would lose its formatting, comments and suggestions. Change only its name.`,
    )
  }
  if (args.path === undefined) {
    return updateFile(access, target.facts.id, { name: newName }, {}, run.signal)
  }
  const source = await readSourceOf(run, args.path, limits)
  return access.transfer.replace(
    target.facts.id,
    {
      metadata: { ...(newName === undefined ? {} : { name: newName }) },
      media: { mediaType: target.facts.mimeType, data: source.data },
      uploadType: "resumable",
    },
    { signal: run.signal },
  )
}
