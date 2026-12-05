import { describe, expect, it } from "vitest"
import {
  NO_FILE_SYSTEM,
  type WorkspaceFileReader,
  workspaceConnectorFiles,
} from "../src/host/workspace-connectors/files"

function reader(log: string[]): WorkspaceFileReader {
  return {
    async resolve(path, options) {
      log.push(`resolve ${path} in ${options.cwd} signal=${options.signal !== undefined}`)
      return { path: `${options.cwd}/${path}` }
    },
    async readBytes(target, signal, maxBytes) {
      log.push(
        `read ${(target as { path: string }).path} max=${maxBytes} signal=${signal !== undefined}`,
      )
      return new Uint8Array([1, 2, 3])
    },
  }
}

describe("the files of a Workspace connector run", () => {
  it("read through DSH's fs from the calling session's working directory, and cannot write", async () => {
    const log: string[] = []
    const files = workspaceConnectorFiles(
      { fs: () => reader(log), directory: (sessionId) => `/src/${sessionId}` },
      "dev",
    )
    expect(files.workspace).toBe("/src/dev")
    expect(files.writeFile).toBeUndefined()
    const signal = new AbortController().signal
    await expect(files.readFile("a.txt", { maxBytes: 10, signal })).resolves.toEqual(
      new Uint8Array([1, 2, 3]),
    )
    await files.readFile("b.txt", { maxBytes: 5 })
    expect(log).toEqual([
      "resolve a.txt in /src/dev signal=true",
      "read /src/dev/a.txt max=10 signal=true",
      "resolve b.txt in /src/dev signal=false",
      "read /src/dev/b.txt max=5 signal=false",
    ])
  })

  it("fails clearly when DSH's fs is not there", async () => {
    const files = workspaceConnectorFiles({ fs: () => undefined, directory: () => "/src" }, "dev")
    await expect(files.readFile("a.txt", { maxBytes: 10 })).rejects.toThrow(NO_FILE_SYSTEM)
  })
})
