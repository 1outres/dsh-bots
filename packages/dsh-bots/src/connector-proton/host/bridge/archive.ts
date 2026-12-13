import { Readable } from "node:stream"
import { createGunzip } from "node:zlib"

const BLOCK = 512
const MAX_HEADER_DATA = 64 * 1024

interface Header {
  readonly name: string
  readonly type: string
  readonly size: number
}

const text = (bytes: Uint8Array) => {
  const end = bytes.indexOf(0)
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end))
}

function sizeOf(field: Uint8Array): number {
  if (((field[0] ?? 0) & 0x80) !== 0) {
    let value = (field[0] ?? 0) & 0x7f
    for (const byte of field.subarray(1)) value = value * 256 + byte
    return value
  }
  const digits = text(field).trim()
  return digits === "" ? 0 : Number.parseInt(digits, 8)
}

function headerOf(block: Uint8Array): Header | undefined {
  if (block.every((byte) => byte === 0)) return undefined
  const name = text(block.subarray(0, 100))
  const magic = text(block.subarray(257, 263))
  const prefix = magic === "ustar" ? text(block.subarray(345, 500)) : ""
  return {
    name: prefix === "" ? name : `${prefix}/${name}`,
    type: String.fromCharCode(block[156] ?? 0),
    size: sizeOf(block.subarray(124, 136)),
  }
}

function paxPath(data: Uint8Array): string | undefined {
  let rest = new TextDecoder().decode(data)
  let path: string | undefined
  while (rest.length > 0) {
    const space = rest.indexOf(" ")
    const length = Number.parseInt(rest.slice(0, space), 10)
    if (space <= 0 || !Number.isFinite(length) || length <= space) break
    const record = rest.slice(space + 1, length - 1)
    const equals = record.indexOf("=")
    if (record.slice(0, equals) === "path") path = record.slice(equals + 1)
    rest = rest.slice(length)
  }
  return path
}

const METADATA = new Set(["x", "g", "L", "K"])

const normalized = (name: string) => name.replace(/^(\.\/)+/, "")

class TarReader {
  private chunks: Uint8Array[] = []
  private length = 0

  push(chunk: Uint8Array) {
    this.chunks.push(chunk)
    this.length += chunk.length
  }

  take(length: number): Uint8Array | undefined {
    if (this.length < length) return undefined
    const out = new Uint8Array(length)
    let at = 0
    while (at < length) {
      const chunk = this.chunks[0] as Uint8Array
      const part = Math.min(chunk.length, length - at)
      out.set(chunk.subarray(0, part), at)
      at += part
      this.drop(part)
    }
    return out
  }

  skip(length: number): number {
    let skipped = 0
    while (skipped < length && this.chunks.length > 0) {
      const chunk = this.chunks[0] as Uint8Array
      const part = Math.min(chunk.length, length - skipped)
      skipped += part
      this.drop(part)
    }
    return skipped
  }

  private drop(count: number) {
    const chunk = this.chunks[0] as Uint8Array
    this.length -= count
    if (count === chunk.length) this.chunks.shift()
    else this.chunks[0] = chunk.subarray(count)
  }
}

type State =
  | { readonly kind: "header" }
  | { readonly kind: "meta"; readonly type: string; readonly size: number }
  | { readonly kind: "skip"; left: number }
  | { readonly kind: "take"; readonly size: number }
  | { readonly kind: "after"; left: number }

const padded = (size: number) => Math.ceil(size / BLOCK) * BLOCK

export async function extractEntry(
  gzipped: Uint8Array,
  entry: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const reader = new TarReader()
  const stream = Readable.from([gzipped]).pipe(createGunzip())
  let state: State = { kind: "header" }
  let pendingName: string | undefined
  let found: Uint8Array | undefined
  try {
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      reader.push(chunk)
      for (;;) {
        if (state.kind === "skip" || state.kind === "after") {
          state.left -= reader.skip(state.left)
          if (state.left > 0) break
          state = { kind: "header" }
          continue
        }
        if (state.kind === "meta") {
          const data = reader.take(padded(state.size))
          if (data === undefined) break
          const body = data.subarray(0, state.size)
          if (state.type === "x") pendingName = paxPath(body) ?? pendingName
          if (state.type === "L") pendingName = text(body)
          state = { kind: "header" }
          continue
        }
        if (state.kind === "take") {
          const data = reader.take(state.size)
          if (data === undefined) break
          found = data
          state = { kind: "after", left: padded(state.size) - state.size }
          continue
        }
        const block = reader.take(BLOCK)
        if (block === undefined) break
        const header = headerOf(block)
        if (header === undefined) {
          if (found === undefined) throw new Error(`the archive has no ${entry}`)
          return found
        }
        if (METADATA.has(header.type)) {
          if (header.size > MAX_HEADER_DATA)
            throw new Error("the archive has a header that is too large")
          state = { kind: "meta", type: header.type, size: header.size }
          continue
        }
        const name = normalized(pendingName ?? header.name)
        pendingName = undefined
        if (name !== entry) {
          state = { kind: "skip", left: padded(header.size) }
          continue
        }
        if (found !== undefined) throw new Error(`the archive has more than one ${entry}`)
        if (header.type !== "0" && header.type !== "\0") {
          throw new Error(`${entry} in the archive is not a regular file`)
        }
        if (header.size > maxBytes)
          throw new Error(`${entry} in the archive is larger than expected`)
        state = { kind: "take", size: header.size }
      }
    }
  } finally {
    stream.destroy()
  }
  throw new Error("the archive ends too early")
}
