import { randomBytes } from "node:crypto"
import type { drive_v3 } from "@googleapis/drive"
import { GoogleApiError } from "../google"
import { DRIVE_FILE_FIELDS } from "./facts"

export interface DriveBytes {
  readonly mediaType: string
  readonly data: Uint8Array
}

export interface DriveUpload {
  readonly metadata: drive_v3.Schema$File
  readonly media: DriveBytes
  readonly uploadType: "resumable" | "multipart"
}

export interface DriveReadRequest {
  readonly maxBytes: number
  readonly signal: AbortSignal
}

export interface DriveWriteRequest {
  readonly signal: AbortSignal
}

export interface DriveTransfer {
  exportFile(fileId: string, mediaType: string, request: DriveReadRequest): Promise<Uint8Array>
  media(fileId: string, request: DriveReadRequest): Promise<Uint8Array>
  create(upload: DriveUpload, request: DriveWriteRequest): Promise<drive_v3.Schema$File>
  replace(
    fileId: string,
    upload: DriveUpload,
    request: DriveWriteRequest,
  ): Promise<drive_v3.Schema$File>
}

export interface DriveTransferOptions {
  readonly rootUrl: string
  readonly token: () => Promise<string>
}

function reasonOf(text: string): string | undefined {
  const parsed = ((): unknown => {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  })()
  const errors = (parsed as { error?: { errors?: readonly { reason?: unknown }[] } } | undefined)
    ?.error?.errors
  const reason = Array.isArray(errors) ? errors[0]?.reason : undefined
  return typeof reason === "string" && reason !== "" ? reason : undefined
}

function detailOf(text: string): string {
  const parsed = ((): unknown => {
    try {
      return JSON.parse(text)
    } catch {
      return undefined
    }
  })()
  const message = (parsed as { error?: { message?: unknown } } | undefined)?.error?.message
  if (typeof message === "string" && message !== "") return message
  return text.slice(0, 500)
}

function bodyOf(data: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(data.byteLength)
  new Uint8Array(copy).set(data)
  return copy
}

async function failureOf(response: Response): Promise<GoogleApiError> {
  const text = await response.text()
  return new GoogleApiError(response.status, detailOf(text), reasonOf(text))
}

async function bytesOf(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.ok) throw await failureOf(response)
  if (response.body === null) return new Uint8Array()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    total += chunk.value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error(`the file is larger than ${maxBytes} bytes, so nothing was read`)
    }
    chunks.push(chunk.value)
  }
  const data = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    data.set(chunk, offset)
    offset += chunk.byteLength
  }
  return data
}

async function fileOf(response: Response): Promise<drive_v3.Schema$File> {
  if (!response.ok) throw await failureOf(response)
  const body = (await response.json()) as Partial<drive_v3.Schema$File>
  if (typeof body.id !== "string" || body.id === "") {
    throw new Error("Google Drive gave no id of the file it wrote")
  }
  return body as drive_v3.Schema$File
}

export function createDriveTransfer(options: DriveTransferOptions): DriveTransfer {
  const url = (path: string, query: Readonly<Record<string, string>> = {}): string => {
    const target = new URL(path, options.rootUrl)
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value)
    return target.href
  }
  const authorization = async () => ({ authorization: `Bearer ${await options.token()}` })
  const read = async (target: string, request: DriveReadRequest): Promise<Uint8Array> => {
    const response = await fetch(target, {
      headers: await authorization(),
      signal: request.signal,
    })
    return bytesOf(response, request.maxBytes)
  }
  const resumable = async (
    upload: DriveUpload,
    request: DriveWriteRequest,
    fileId: string | undefined,
  ): Promise<drive_v3.Schema$File> => {
    const start = await fetch(
      url(
        fileId === undefined
          ? "upload/drive/v3/files"
          : `upload/drive/v3/files/${encodeURIComponent(fileId)}`,
        {
          uploadType: "resumable",
          supportsAllDrives: "true",
          fields: DRIVE_FILE_FIELDS,
        },
      ),
      {
        method: fileId === undefined ? "POST" : "PATCH",
        headers: {
          ...(await authorization()),
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-type": upload.media.mediaType,
          "x-upload-content-length": String(upload.media.data.byteLength),
        },
        body: JSON.stringify(upload.metadata),
        signal: request.signal,
      },
    )
    if (!start.ok) throw await failureOf(start)
    const location = start.headers.get("location")
    if (location === null || location === "") {
      throw new Error("Google Drive did not give the address of the upload")
    }
    const written = await fetch(location, {
      method: "PUT",
      headers: {
        "content-type": upload.media.mediaType,
        "content-length": String(upload.media.data.byteLength),
      },
      body: bodyOf(upload.media.data),
      signal: request.signal,
    })
    return fileOf(written)
  }
  const multipart = async (
    upload: DriveUpload,
    request: DriveWriteRequest,
  ): Promise<drive_v3.Schema$File> => {
    const boundary = `dsh${randomBytes(8).toString("hex")}`
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(upload.metadata)}\r\n`,
      ),
      Buffer.from(`--${boundary}\r\nContent-Type: ${upload.media.mediaType}\r\n\r\n`),
      Buffer.from(upload.media.data),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const response = await fetch(
      url("upload/drive/v3/files", {
        uploadType: "multipart",
        supportsAllDrives: "true",
        fields: DRIVE_FILE_FIELDS,
      }),
      {
        method: "POST",
        headers: {
          ...(await authorization()),
          "content-type": `multipart/related; boundary=${boundary}`,
          "content-length": String(body.byteLength),
        },
        body: bodyOf(body),
        signal: request.signal,
      },
    )
    return fileOf(response)
  }
  return {
    exportFile: (fileId, mediaType, request) =>
      read(
        url(`drive/v3/files/${encodeURIComponent(fileId)}/export`, {
          mimeType: mediaType,
          supportsAllDrives: "true",
        }),
        request,
      ),
    media: (fileId, request) =>
      read(
        url(`drive/v3/files/${encodeURIComponent(fileId)}`, {
          alt: "media",
          supportsAllDrives: "true",
        }),
        request,
      ),
    create: (upload, request) =>
      upload.uploadType === "resumable"
        ? resumable(upload, request, undefined)
        : multipart(upload, request),
    replace: (fileId, upload, request) => resumable(upload, request, fileId),
  }
}
