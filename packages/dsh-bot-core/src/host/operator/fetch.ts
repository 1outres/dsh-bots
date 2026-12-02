import { formatBytes } from "../channels/inbound"
import { sanitizeFileName } from "../channels/inbox"
import type { EnvironmentFileSystem } from "../files"
import type { AttachmentRef, FetchSource } from "../managed/deliverables"

export type FetchPlace =
  | { readonly kind: "bot"; readonly botId: string }
  | { readonly kind: "host" }

export interface SessionInbox {
  readonly root: string
  save(folder: string, name: string, data: Uint8Array, signal: AbortSignal): Promise<string>
}

export interface SessionFetchDeps {
  readImage(ref: AttachmentRef, signal: AbortSignal): Promise<Uint8Array>
  readFile(ref: AttachmentRef, signal: AbortSignal): AsyncIterable<Uint8Array>
  fsOf(place: FetchPlace): EnvironmentFileSystem | undefined
  inboxOf(botId: string): SessionInbox | undefined
  readonly maxBytes: number
  signal(): AbortSignal
}

export interface FetchRequest {
  readonly botId: string
  readonly sessionId: string
  readonly place: FetchPlace
  readonly source: FetchSource
}

export interface FetchedFile {
  readonly path: string
  readonly name: string
  readonly bytes: number
}

export interface SessionFetch {
  fetch(request: FetchRequest): Promise<FetchedFile>
}

export const SESSION_INBOX_FOLDER = "sessions"

export class SessionFetchError extends Error {
  constructor(message: string) {
    super(`session_fetch: ${message}`)
    this.name = "SessionFetchError"
  }
}

const quote = (value: string) => JSON.stringify(value)

export function createSessionFetch(deps: SessionFetchDeps): SessionFetch {
  const tooLarge = (name: string, bytes?: number) =>
    new SessionFetchError(
      bytes === undefined
        ? `${quote(name)} has more than the ${formatBytes(deps.maxBytes)} limit`
        : `${quote(name)} has ${formatBytes(bytes)}, more than the ${formatBytes(deps.maxBytes)} limit`,
    )

  const collect = async (name: string, chunks: AsyncIterable<Uint8Array>) => {
    const parts: Uint8Array[] = []
    let total = 0
    for await (const chunk of chunks) {
      total += chunk.byteLength
      if (total > deps.maxBytes) throw tooLarge(name)
      parts.push(chunk)
    }
    const data = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
      data.set(part, offset)
      offset += part.byteLength
    }
    return data
  }

  const readPresented = async (
    place: FetchPlace,
    name: string,
    path: string,
    signal: AbortSignal,
  ) => {
    const fs = deps.fsOf(place)
    if (fs === undefined)
      throw new SessionFetchError("the files of this session cannot be read now")
    const entry = await fs.lstat(path, {}, signal)
    if (entry?.type !== "file") throw new SessionFetchError(`no regular file at ${quote(path)}`)
    const target = await fs.resolve(path, { signal })
    const info = await fs.stat(target, signal)
    if (info?.type !== "file") throw new SessionFetchError(`no regular file at ${quote(path)}`)
    if (info.size !== undefined && info.size > deps.maxBytes) throw tooLarge(name, info.size)
    return fs.readBytes(target, signal, deps.maxBytes)
  }

  const read = async (request: FetchRequest, signal: AbortSignal): Promise<Uint8Array> => {
    const { source } = request
    switch (source.kind) {
      case "presented":
        return readPresented(request.place, source.file.name, source.file.path, signal)
      case "image":
        if (source.bytes > deps.maxBytes) throw tooLarge(source.name, source.bytes)
        return deps.readImage(source.ref, signal)
      case "file":
        if (source.bytes > deps.maxBytes) throw tooLarge(source.name, source.bytes)
        return collect(source.name, deps.readFile(source.ref, signal))
    }
  }

  const nameOf = (source: FetchSource) =>
    sanitizeFileName(source.kind === "presented" ? source.file.name : source.name)

  return {
    async fetch(request) {
      const inbox = deps.inboxOf(request.botId)
      if (inbox === undefined) {
        throw new SessionFetchError("the bot's environment cannot take files right now")
      }
      const signal = deps.signal()
      const data = await read(request, signal)
      if (data.byteLength > deps.maxBytes) throw tooLarge(nameOf(request.source), data.byteLength)
      const folder = `${inbox.root}/${SESSION_INBOX_FOLDER}/${request.sessionId}`
      const path = await inbox.save(folder, nameOf(request.source), data, signal)
      return { path, name: path.slice(path.lastIndexOf("/") + 1), bytes: data.byteLength }
    },
  }
}
