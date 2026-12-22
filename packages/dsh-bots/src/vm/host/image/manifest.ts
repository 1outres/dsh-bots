import type { BotEnvironmentImageFile } from "@loutres/dsh-bot-core"
import { dshVersionIn, isDshRange, isDshVersion } from "./dsh-range"

export interface ImagePart {
  readonly name: string
  readonly bytes: number
  readonly sha256: string
}

export interface ImageManifest {
  readonly dshBuild: string
  readonly dshRange: string
  readonly image: BotEnvironmentImageFile
  readonly parts: readonly ImagePart[]
}

export type ManifestReading =
  | { readonly ok: true; readonly manifest: ImageManifest }
  | { readonly ok: false; readonly reason: string }

export const MANIFEST_FILE = "manifest.txt"
const SUPPORTED_FORMAT = "2"
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const BYTES = /^[1-9][0-9]*$/
const SHA256 = /^[0-9a-f]{64}$/

type ValueRecord = "format" | "dsh-build" | "dsh-range"

function fileOf(fields: readonly string[], record: string): ImagePart | string {
  if (fields.length !== 3) return `"${record}" needs a name, a size and a sha256`
  const [name, bytes, sha256] = fields as [string, string, string]
  if (!NAME.test(name) || name === MANIFEST_FILE) return `"${name}" is not a file name`
  if (!BYTES.test(bytes) || !Number.isSafeInteger(Number(bytes))) return `"${bytes}" is not a size`
  if (!SHA256.test(sha256)) return `"${sha256}" is not a sha256`
  return { name, bytes: Number(bytes), sha256 }
}

function recordValue(record: ValueRecord, fields: readonly string[]): string | { error: string } {
  if (record === "dsh-range") {
    const range = fields.join(" ")
    if (range === "") return { error: `"${record}" needs a value` }
    if (!isDshRange(range)) return { error: `"${range}" is not a DSH version range` }
    return range
  }
  if (fields.length !== 1 || fields[0] === "") return { error: `"${record}" needs one value` }
  const value = fields[0] as string
  if (record === "dsh-build" && !isDshVersion(value))
    return { error: `"${value}" is not a DSH version` }
  return value
}

export function parseManifest(text: string): ManifestReading {
  const fail = (reason: string): ManifestReading => ({ ok: false, reason })
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n")
  const values = new Map<ValueRecord, string>()
  let image: ImagePart | undefined
  const parts: ImagePart[] = []
  for (const [index, line] of lines.entries()) {
    const [record, ...fields] = line.split(" ")
    const at = `line ${index + 1}`
    switch (record) {
      case "format":
      case "dsh-build":
      case "dsh-range": {
        const value = recordValue(record, fields)
        if (typeof value !== "string") return fail(`${at}: ${value.error}`)
        if (values.has(record)) return fail(`${at}: "${record}" appears twice`)
        values.set(record, value)
        break
      }
      case "image":
      case "part": {
        const file = fileOf(fields, record)
        if (typeof file === "string") return fail(`${at}: ${file}`)
        if (record === "image") {
          if (image !== undefined) return fail(`${at}: "image" appears twice`)
          image = file
        } else {
          if (parts.some((part) => part.name === file.name))
            return fail(`${at}: the part ${file.name} appears twice`)
          parts.push(file)
        }
        break
      }
      default:
        return fail(`${at}: unknown record "${record}"`)
    }
  }
  const format = values.get("format")
  if (format !== SUPPORTED_FORMAT) {
    return fail(`it has format ${format ?? "(none)"}, this plugin reads format ${SUPPORTED_FORMAT}`)
  }
  const dshBuild = values.get("dsh-build")
  const dshRange = values.get("dsh-range")
  if (dshBuild === undefined) return fail("it names no DSH build version")
  if (dshRange === undefined) return fail("it names no DSH range")
  if (!dshVersionIn(dshBuild, dshRange))
    return fail(`it was built with DSH ${dshBuild}, which is not in its range ${dshRange}`)
  if (image === undefined) return fail("it names no image")
  if (parts.length === 0) return fail("it lists no parts")
  const sum = parts.reduce((total, part) => total + part.bytes, 0)
  if (sum !== image.bytes) return fail(`its parts have ${sum} bytes, the image ${image.bytes}`)
  if (parts.some((part) => part.name === image.name))
    return fail(`a part has the image's name ${image.name}`)
  return {
    ok: true,
    manifest: {
      dshBuild,
      dshRange,
      image: { name: image.name, bytes: image.bytes, fingerprint: image.sha256 },
      parts,
    },
  }
}
