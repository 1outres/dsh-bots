import { decodeBase64 } from "../base64"
import type { MainViewClient } from "./client"

export interface TimelineImages {
  load(botId: string, sessionId: string, attachmentId: string): Promise<string>
  dispose(): void
}

export function createTimelineImages(client: Pick<MainViewClient, "image">): TimelineImages {
  const urls = new Map<string, Promise<string>>()
  const made = new Set<string>()
  return {
    load(botId, sessionId, attachmentId) {
      const key = `${botId}\n${sessionId}\n${attachmentId}`
      const known = urls.get(key)
      if (known !== undefined) return known
      const loading = client.image(botId, sessionId, attachmentId).then((image) => {
        const url = URL.createObjectURL(
          new Blob([decodeBase64(image.data)], { type: image.mediaType }),
        )
        made.add(url)
        return url
      })
      urls.set(key, loading)
      loading.catch(() => {
        if (urls.get(key) === loading) urls.delete(key)
      })
      return loading
    },
    dispose() {
      for (const url of made) URL.revokeObjectURL(url)
      made.clear()
      urls.clear()
    },
  }
}
