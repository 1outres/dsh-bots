import type { BotConnectorFiles } from "../../connector-contract"
import type { FileTarget } from "../files"

export interface WorkspaceFileReader {
  resolve(path: string, options: { cwd: string; signal?: AbortSignal }): Promise<FileTarget>
  readBytes(
    target: FileTarget,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array>
}

export interface WorkspaceConnectorFilesDeps {
  fs(): WorkspaceFileReader | undefined
  directory(sessionId: string): string
}

export const NO_FILE_SYSTEM = "DSH's file system is not available, so the file cannot be read"

export function workspaceConnectorFiles(
  deps: WorkspaceConnectorFilesDeps,
  sessionId: string,
): BotConnectorFiles {
  const workspace = deps.directory(sessionId)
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
  }
}
