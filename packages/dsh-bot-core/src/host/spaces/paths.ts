import { SPACE_LIMITS } from "../../shared/spaces"

export const MAX_REQUEST_BYTES = SPACE_LIMITS.requestBytes
export const SPACES_DIRECTORY = "spaces"

export const SPACE_ENTRY = "index.html"

export const RESERVED_SEGMENT = "_dsh"

const TEXT = "; charset=utf-8"

export const UNKNOWN_CONTENT_TYPE = "application/octet-stream"

export const SPACE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  html: `text/html${TEXT}`,
  htm: `text/html${TEXT}`,
  xhtml: `application/xhtml+xml${TEXT}`,
  css: `text/css${TEXT}`,
  js: `text/javascript${TEXT}`,
  mjs: `text/javascript${TEXT}`,
  json: `application/json${TEXT}`,
  map: `application/json${TEXT}`,
  jsonld: `application/ld+json${TEXT}`,
  webmanifest: `application/manifest+json${TEXT}`,
  txt: `text/plain${TEXT}`,
  log: `text/plain${TEXT}`,
  csv: `text/csv${TEXT}`,
  tsv: `text/tab-separated-values${TEXT}`,
  xml: `application/xml${TEXT}`,
  md: `text/markdown${TEXT}`,
  markdown: `text/markdown${TEXT}`,
  yaml: `application/yaml${TEXT}`,
  yml: `application/yaml${TEXT}`,
  toml: `application/toml${TEXT}`,
  ics: `text/calendar${TEXT}`,
  vtt: `text/vtt${TEXT}`,
  srt: "application/x-subrip",
  svg: `image/svg+xml${TEXT}`,
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  weba: "audio/webm",
  mid: "audio/midi",
  midi: "audio/midi",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  pdf: "application/pdf",
  glb: "model/gltf-binary",
  gltf: `model/gltf+json${TEXT}`,
  obj: "model/obj",
  stl: "model/stl",
  usdz: "model/vnd.usdz+zip",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  bz2: "application/x-bzip2",
  xz: "application/x-xz",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
  wasm: "application/wasm",
}

export const spaceDirectoryOf = (slug: string) => `${SPACES_DIRECTORY}/${slug}`

export type SpacePathProblem = "segment" | "hidden" | "reserved"

const CONTROL = /\p{Cc}/u
const SEPARATOR = /[/\\]/

export function segmentProblem(segment: string, first: boolean): SpacePathProblem | undefined {
  if (segment.startsWith(".")) return "hidden"
  if (segment === "" || SEPARATOR.test(segment) || CONTROL.test(segment)) return "segment"
  if (first && segment === RESERVED_SEGMENT) return "reserved"
  return undefined
}

export function contentTypeOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1)
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return UNKNOWN_CONTENT_TYPE
  return SPACE_CONTENT_TYPES[name.slice(dot + 1).toLowerCase()] ?? UNKNOWN_CONTENT_TYPE
}

export function spacePathProblem(path: string): SpacePathProblem | undefined {
  const segments = path.split("/")
  for (const [index, segment] of segments.entries()) {
    const problem = segmentProblem(segment, index === 0)
    if (problem !== undefined) return problem
  }
  return undefined
}

export function requestedPath(raw: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return undefined
  }
  if (decoded === "" || decoded.endsWith("/")) decoded = `${decoded}${SPACE_ENTRY}`
  return spacePathProblem(decoded) === undefined ? decoded : undefined
}

const DOCUMENT_TYPES = [`text/html${TEXT}`, `application/xhtml+xml${TEXT}`]

export const isDocumentPath = (path: string) => DOCUMENT_TYPES.includes(contentTypeOf(path))

function relaySegmentsOk(decoded: string): boolean {
  if (decoded === "") return true
  if (decoded.startsWith("/")) return false
  const segments = decoded.split("/")
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1
    if (segment === "" && last) continue
    if (segment === "" || segment === "." || segment === "..") return false
    if (SEPARATOR.test(segment) || CONTROL.test(segment)) return false
    if (index === 0 && segment === RESERVED_SEGMENT) return false
  }
  return true
}

export function relayDecodedPath(decoded: string): string | undefined {
  if (/[?#]/u.test(decoded)) return undefined
  return relaySegmentsOk(decoded) ? decoded : undefined
}

export function relayPath(raw: string): string | undefined {
  if (/[?#]/u.test(raw)) return undefined
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return undefined
  }
  return relaySegmentsOk(decoded) ? raw : undefined
}
