import { decodeBase64 } from "../base64"
import type { BotFilesClient } from "../files"
import { imageMimeType, MAX_IMAGE_BYTES } from "../files/preview"

export interface PresentedImages {
  load(sessionId: string, path: string): Promise<string | undefined>
  dispose(): void
}

export function createPresentedImages(
  files: Pick<BotFilesClient, "stat" | "readBytes">,
): PresentedImages {
  const loaded = new Map<string, Promise<string | undefined>>()
  const urls = new Set<string>()
  let disposed = false

  const read = async (
    sessionId: string,
    path: string,
    mime: string,
  ): Promise<string | undefined> => {
    const stat = await files.stat(sessionId, path)
    if (stat.bytes !== undefined && stat.bytes > MAX_IMAGE_BYTES) return undefined
    const bytes = await files.readBytes(sessionId, path)
    const url = URL.createObjectURL(new Blob([decodeBase64(bytes.base64)], { type: mime }))
    if (disposed) {
      URL.revokeObjectURL(url)
      return undefined
    }
    urls.add(url)
    return url
  }

  return {
    load(sessionId, path) {
      if (disposed) return Promise.resolve(undefined)
      const mime = imageMimeType(path)
      if (mime === undefined) return Promise.resolve(undefined)
      const key = `${sessionId}\n${path}`
      const known = loaded.get(key)
      if (known !== undefined) return known
      const loading = read(sessionId, path, mime)
      loaded.set(key, loading)
      loading.catch(() => {
        if (loaded.get(key) === loading) loaded.delete(key)
      })
      return loading
    },
    dispose() {
      disposed = true
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
      loaded.clear()
    },
  }
}
