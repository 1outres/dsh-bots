import { formatBytes } from "../channels/inbound"
import { sanitizeFileName } from "../channels/inbox"
import type { EnvironmentFileSystem, FileTarget } from "../files"
import type { AttachmentRef, FetchSource } from "../managed/deliverables"
import type { InboxDigest, InboxUpload, SessionInbox } from "./inbox"
import { createProgressWatch, type Later } from "./progress"

export type FetchPlace =
  | { readonly kind: "bot"; readonly botId: string }
  | { readonly kind: "host" }

export interface Sha256 {
  update(chunk: Uint8Array): void
  digest(): string
}

export interface SessionFetchDeps {
  readImage(ref: AttachmentRef, signal: AbortSignal): Promise<Uint8Array>
  readFile(ref: AttachmentRef, signal: AbortSignal): AsyncIterable<Uint8Array>
  fsOf(place: FetchPlace): EnvironmentFileSystem | undefined
  inboxOf(botId: string): SessionInbox | undefined
  readonly maxBytes: number
  readonly chunkBytes: number
  readonly stallMs: number
  readonly later: Later
  sha256(): Sha256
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
  readonly sha256: string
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

type HeldSource = Extract<FetchSource, { readonly ref: AttachmentRef }>

interface FetchRead {
  readonly name: string
  readonly bytes: number
  chunks(signal: AbortSignal): AsyncIterable<Uint8Array>
}

const quote = (value: string) => JSON.stringify(value)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const abortReason = (signal: AbortSignal): Error =>
  signal.reason instanceof Error ? signal.reason : new Error("the transfer was stopped")

const untilStopped = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const stop = () => reject(abortReason(signal))
    if (signal.aborted) {
      stop()
      void work.catch(() => undefined)
      return
    }
    signal.addEventListener("abort", stop, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop)
        reject(error)
      },
    )
  })

const stallLabel = (ms: number) => (ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`)

async function* singleChunk(data: Uint8Array): AsyncIterable<Uint8Array> {
  yield data
}

export function createSessionFetch(deps: SessionFetchDeps): SessionFetch {
  const tooLarge = (name: string, bytes?: number) =>
    new SessionFetchError(
      bytes === undefined
        ? `${quote(name)} has more than the ${formatBytes(deps.maxBytes)} limit`
        : `${quote(name)} has ${formatBytes(bytes)}, more than the ${formatBytes(deps.maxBytes)} limit`,
    )

  const changed = (name: string) =>
    new SessionFetchError(`${quote(name)} changed while it was read`)

  const notIntact = (name: string, expected: InboxDigest, actual: InboxDigest) =>
    new SessionFetchError(
      `${quote(name)} did not arrive intact: got sha256 ${actual.sha256} (${formatBytes(actual.bytes)}), expected ${expected.sha256} (${formatBytes(expected.bytes)})`,
    )

  const nameOf = (source: FetchSource) =>
    sanitizeFileName(source.kind === "presented" ? source.file.name : source.name)

  async function* ranges(
    fs: EnvironmentFileSystem,
    target: FileTarget,
    name: string,
    size: number,
    version: string,
    signal: AbortSignal,
  ): AsyncIterable<Uint8Array> {
    let offset = 0
    while (offset < size) {
      signal.throwIfAborted()
      const length = Math.min(deps.chunkBytes, size - offset)
      const data = await fs.readByteRange(target, { offset, length }, signal)
      if (data.byteLength === 0) throw changed(name)
      yield data
      offset += data.byteLength
    }
    const after = await fs.stat(target, signal)
    if (after?.version !== version) throw changed(name)
  }

  const openPresented = async (
    place: FetchPlace,
    name: string,
    path: string,
    signal: AbortSignal,
  ): Promise<FetchRead> => {
    const fs = deps.fsOf(place)
    if (fs === undefined)
      throw new SessionFetchError("the files of this session cannot be read now")
    const entry = await fs.lstat(path, {}, signal)
    if (entry?.type !== "file") throw new SessionFetchError(`no regular file at ${quote(path)}`)
    const target = await fs.resolve(path, { signal })
    const info = await fs.stat(target, signal)
    if (info?.type !== "file") throw new SessionFetchError(`no regular file at ${quote(path)}`)
    const size = info.size
    if (size === undefined) {
      throw new SessionFetchError(`cannot tell the size of ${quote(path)}`)
    }
    if (size > deps.maxBytes) throw tooLarge(name, size)
    const version = info.version
    return {
      name,
      bytes: size,
      chunks: (next) => ranges(fs, target, name, size, version, next),
    }
  }

  const openImage = async (source: HeldSource, signal: AbortSignal): Promise<FetchRead> => {
    const name = nameOf(source)
    if (source.bytes > deps.maxBytes) throw tooLarge(name, source.bytes)
    const data = await deps.readImage(source.ref, signal)
    if (data.byteLength > deps.maxBytes) throw tooLarge(name, data.byteLength)
    return { name, bytes: data.byteLength, chunks: () => singleChunk(data) }
  }

  const openFile = (source: HeldSource): FetchRead => {
    const name = nameOf(source)
    if (source.bytes > deps.maxBytes) throw tooLarge(name, source.bytes)
    return {
      name,
      bytes: source.bytes,
      chunks: (signal) => deps.readFile(source.ref, signal),
    }
  }

  const open = async (request: FetchRequest, signal: AbortSignal): Promise<FetchRead> => {
    const { source } = request
    switch (source.kind) {
      case "presented":
        return openPresented(request.place, nameOf(source), source.file.path, signal)
      case "image":
        return openImage(source, signal)
      case "file":
        return openFile(source)
    }
  }

  const discard = async (upload: InboxUpload | undefined): Promise<string | undefined> => {
    if (upload === undefined) return undefined
    try {
      await upload.discard()
      return undefined
    } catch (error) {
      return `the temporary file could not be removed: ${messageOf(error)}`
    }
  }

  return {
    async fetch(request) {
      const inbox = deps.inboxOf(request.botId)
      if (inbox === undefined) {
        throw new SessionFetchError("the bot's environment cannot take files right now")
      }
      const operator = deps.signal()
      const watch = createProgressWatch(deps.stallMs, deps.later)
      const signal = AbortSignal.any([operator, watch.signal])
      let upload: InboxUpload | undefined
      try {
        const source = await open(request, signal)
        const folder = `${inbox.root}/${SESSION_INBOX_FOLDER}/${request.sessionId}`
        upload = await inbox.upload({ folder, name: source.name, bytes: source.bytes }, signal)
        const hash = deps.sha256()
        const chunks = source.chunks(signal)[Symbol.asyncIterator]()
        let sent = 0
        let exhausted = false
        try {
          for (;;) {
            const step = await untilStopped(chunks.next(), signal)
            if (step.done === true) {
              exhausted = true
              break
            }
            const chunk = step.value
            if (chunk.byteLength === 0) continue
            sent += chunk.byteLength
            if (sent > source.bytes) throw changed(source.name)
            hash.update(chunk)
            watch.touch()
            await upload.write(chunk)
            watch.touch()
          }
        } finally {
          if (!exhausted) {
            const closing = chunks.return?.()
            void closing?.catch(() => undefined)
          }
        }
        if (sent !== source.bytes) throw changed(source.name)
        const sha256 = hash.digest()
        watch.touch()
        const outcome = await upload.finish({ bytes: sent, sha256 })
        watch.touch()
        if (outcome.kind === "mismatch") {
          throw notIntact(source.name, { bytes: sent, sha256 }, outcome.actual)
        }
        const name = outcome.path.slice(outcome.path.lastIndexOf("/") + 1)
        return { path: outcome.path, name, bytes: sent, sha256 }
      } catch (error) {
        const cleanup = await discard(upload)
        if (operator.aborted) throw abortReason(operator)
        if (watch.stopped) {
          throw new SessionFetchError(
            `no data moved for ${stallLabel(deps.stallMs)}, so the transfer stopped`,
          )
        }
        if (cleanup !== undefined) {
          const reason =
            error instanceof SessionFetchError
              ? error.message
              : `session_fetch: ${messageOf(error)}`
          throw new Error(`${reason}; ${cleanup}`)
        }
        throw error
      } finally {
        watch.dispose()
      }
    },
  }
}
