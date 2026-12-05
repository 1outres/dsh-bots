import { describe, expect, it } from "vitest"
import {
  NO_FILE_SYSTEM,
  NO_FILE_SYSTEM_FOR_WRITE,
  type WorkspaceFileReader,
  workspaceConnectorFiles,
} from "../src/host/workspace-connectors/files"
import type {
  WorkspaceWriteRequest,
  WorkspaceWriting,
} from "../src/host/workspace-connectors/write"

function reader(log: string[]): WorkspaceFileReader {
  return {
    async resolve(path, options) {
      log.push(`resolve ${path} in ${options.cwd} signal=${options.signal !== undefined}`)
      return { path: path.startsWith("/") ? path : `${options.cwd}/${path}` }
    },
    async readBytes(target, signal, maxBytes) {
      log.push(
        `read ${(target as { path: string }).path} max=${maxBytes} signal=${signal !== undefined}`,
      )
      return new Uint8Array([1, 2, 3])
    },
    processPath(target) {
      return (target as { path: string }).path
    },
  }
}

function writing(log: string[], available = true): WorkspaceWriting {
  return {
    available: () => available,
    async write(request: WorkspaceWriteRequest) {
      log.push(
        `write ${request.path} from ${request.cwd} session=${request.sessionId} mode=${request.mode?.toString(8) ?? "kept"} signal=${request.signal !== undefined} bytes=${request.data.byteLength}`,
      )
    },
  }
}

describe("the files of a Workspace connector run", () => {
  it("read through DSH's fs from the calling session's working directory", async () => {
    const log: string[] = []
    const files = workspaceConnectorFiles(
      {
        fs: () => reader(log),
        directory: (sessionId) => `/src/${sessionId}`,
        writing: () => undefined,
      },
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

  it("saves into the session's working directory under its sandbox policy", async () => {
    const log: string[] = []
    const files = workspaceConnectorFiles(
      {
        fs: () => reader(log),
        directory: () => "/src/dev",
        writing: () => writing(log),
      },
      "dev",
    )
    const signal = new AbortController().signal
    await files.writeFile?.("parts/report.pdf", new Uint8Array([4, 5]), { signal })
    await files.writeFile?.("/abs/x.bin", new Uint8Array([6]))
    await files.writeFile?.("y.bin", new Uint8Array([7]), { mode: 0o600 })
    expect(log).toEqual([
      "resolve parts/report.pdf in /src/dev signal=true",
      "write /src/dev/parts/report.pdf from /src/dev session=dev mode=kept signal=true bytes=2",
      "resolve /abs/x.bin in /src/dev signal=false",
      "write /abs/x.bin from /src/dev session=dev mode=kept signal=false bytes=1",
      "resolve y.bin in /src/dev signal=false",
      "write /src/dev/y.bin from /src/dev session=dev mode=600 signal=false bytes=1",
    ])
  })

  it("has no writeFile when the DSH cannot confine writes", () => {
    const files = workspaceConnectorFiles(
      {
        fs: () => reader([]),
        directory: () => "/src/dev",
        writing: () => writing([], false),
      },
      "dev",
    )
    expect(files.writeFile).toBeUndefined()
  })

  it("fails clearly when DSH's fs is not there", async () => {
    const files = workspaceConnectorFiles(
      { fs: () => undefined, directory: () => "/src", writing: () => undefined },
      "dev",
    )
    await expect(files.readFile("a.txt", { maxBytes: 10 })).rejects.toThrow(NO_FILE_SYSTEM)
  })

  it("fails clearly when DSH's fs is not there for a write", async () => {
    const files = workspaceConnectorFiles(
      { fs: () => undefined, directory: () => "/src", writing: () => writing([]) },
      "dev",
    )
    await expect(files.writeFile?.("a.txt", new Uint8Array([1]))).rejects.toThrow(
      NO_FILE_SYSTEM_FOR_WRITE,
    )
  })
})
