import type { WriteQueue } from "../storage/lifetime"

export interface SpaceBlobIo {
  read(hash: string): ReadableStream<Uint8Array>
  write(hash: string, bytes: Uint8Array): Promise<void>
  delete(hash: string): Promise<void>
  list(): Promise<readonly string[]>
}

export interface SpaceBlobs {
  put(bytes: Uint8Array): Promise<string>
  hashOf(bytes: Uint8Array): string
  open(hash: string): ReadableStream<Uint8Array>
  collect(referenced: ReadonlySet<string>): Promise<number>
}

export interface SpaceBlobsDeps {
  readonly queue: WriteQueue
  readonly io: SpaceBlobIo
  sha256(bytes: Uint8Array): string
}

const BLOB = /^[0-9a-f]{64}$/

export async function openSpaceBlobs(deps: SpaceBlobsDeps): Promise<SpaceBlobs> {
  const known = new Set((await deps.io.list()).filter((hash) => BLOB.test(hash)))
  return {
    hashOf: (bytes) => deps.sha256(bytes),
    put(bytes) {
      const hash = deps.sha256(bytes)
      return deps.queue.run(async () => {
        if (!known.has(hash)) {
          await deps.io.write(hash, bytes)
          known.add(hash)
        }
        return hash
      })
    },
    open(hash) {
      if (!BLOB.test(hash)) throw new Error(`"${hash}" is not a blob hash`)
      return deps.io.read(hash)
    },
    collect: (referenced) =>
      deps.queue.run(async () => {
        let removed = 0
        for (const hash of [...known]) {
          if (referenced.has(hash)) continue
          await deps.io.delete(hash)
          known.delete(hash)
          removed += 1
        }
        return removed
      }),
  }
}
