export type DownloadPolicy = (url: URL) => boolean

export const httpsOnly: DownloadPolicy = (url) => url.protocol === "https:"

export type Download = (url: string, maxBytes: number, signal: AbortSignal) => Promise<Uint8Array>

export interface DownloadDeps {
  readonly allowed: DownloadPolicy
  later(work: () => void, ms: number): () => void
  readonly connectMs: number
  readonly idleMs: number
}

export const DOWNLOAD_CONNECT_MS = 60_000
export const DOWNLOAD_IDLE_MS = 60_000

class DownloadError extends Error {
  override readonly name = "DownloadError"
}

export function createDownload(deps: DownloadDeps): Download {
  return async (url, maxBytes, signal) => {
    if (!deps.allowed(new URL(url))) {
      throw new DownloadError("Proton Mail Bridge is downloaded over https only")
    }
    const stop = new AbortController()
    let why: string | undefined
    const giveUp = (reason: string) => {
      why ??= reason
      stop.abort()
    }
    const onAbort = () => giveUp("the download was stopped")
    signal.addEventListener("abort", onAbort, { once: true })
    let cancelTimer = deps.later(
      () => giveUp("the download did not answer in time"),
      deps.connectMs,
    )
    const restartIdle = () => {
      cancelTimer()
      cancelTimer = deps.later(() => giveUp("the download stopped sending data"), deps.idleMs)
    }
    try {
      const response = await fetch(url, { signal: stop.signal, redirect: "error" })
      if (!response.ok || response.body === null) {
        throw new DownloadError(`the download answered HTTP ${response.status}`)
      }
      const declared = Number(response.headers.get("content-length") ?? "0")
      if (declared > maxBytes) throw new DownloadError("the download is larger than expected")
      const chunks: Uint8Array[] = []
      let length = 0
      const reader = response.body.getReader()
      restartIdle()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        restartIdle()
        length += value.length
        if (length > maxBytes) {
          await reader.cancel()
          throw new DownloadError("the download is larger than expected")
        }
        chunks.push(value)
      }
      const out = new Uint8Array(length)
      let at = 0
      for (const chunk of chunks) {
        out.set(chunk, at)
        at += chunk.length
      }
      return out
    } catch (error) {
      if (why !== undefined) throw new DownloadError(why)
      throw error
    } finally {
      cancelTimer()
      signal.removeEventListener("abort", onAbort)
    }
  }
}
