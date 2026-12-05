import type { BotConnectorFiles } from "../../connector-contract"
import type { FileTarget } from "../files"
import type { WorkspaceWriting } from "./write"

export interface WorkspaceFileReader {
  resolve(path: string, options: { cwd: string; signal?: AbortSignal }): Promise<FileTarget>
  readBytes(
    target: FileTarget,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array>
  processPath(target: FileTarget): string
}

export interface WorkspaceConnectorFilesDeps {
  fs(): WorkspaceFileReader | undefined
  directory(sessionId: string): string
  writing(): WorkspaceWriting | undefined
}

export const NO_FILE_SYSTEM = "DSH's file system is not available, so the file cannot be read"
export const NO_FILE_SYSTEM_FOR_WRITE =
  "DSH's file system is not available, so the file cannot be saved"

type BotWriteFile = NonNullable<BotConnectorFiles["writeFile"]>

export function workspaceConnectorFiles(
  deps: WorkspaceConnectorFilesDeps,
  sessionId: string,
): BotConnectorFiles {
  const workspace = deps.directory(sessionId)

  const writeFileOf =
    (writing: WorkspaceWriting): BotWriteFile =>
    async (path, data, options = {}) => {
      const fs = deps.fs()
      if (fs === undefined) throw new Error(NO_FILE_SYSTEM_FOR_WRITE)
      const target = await fs.resolve(path, {
        cwd: workspace,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      await writing.write({
        sessionId,
        cwd: workspace,
        path: fs.processPath(target),
        data,
        ...(options.mode === undefined ? {} : { mode: options.mode }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
    }

  const writing = deps.writing()

  return {
    workspace,
    async readFile(path, options) {
      const fs = deps.fs()
      if (fs === undefined) throw new Error(NO_FILE_SYSTEM)
      const target = await fs.resolve(path, {
        cwd: workspace,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
      return fs.readBytes(target, options.signal, options.maxBytes)
    },
    ...(writing?.available() === true ? { writeFile: writeFileOf(writing) } : {}),
  }
}
