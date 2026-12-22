export interface WatchVersion<T> {
  readonly cursor: string | undefined
  versionOf(value: T): string
  withVersion(value: T, version: string): T
}

export function snapshotDigest(text: string): string {
  let left = 0x811c9dc5
  let right = 0x9e3779b9
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    left = Math.imul(left ^ code, 0x01000193)
    right = Math.imul(right ^ code, 0x85ebca6b)
  }
  return `${text.length.toString(36)}-${(left >>> 0).toString(36)}-${(right >>> 0).toString(36)}`
}

export async function* watchStream<T>(
  read: () => T,
  subscribe: (listener: () => void) => () => void,
  signal?: AbortSignal,
  version?: WatchVersion<T>,
): AsyncIterable<T> {
  let dirty = true
  let lastVersion = version?.cursor
  let wake: (() => void) | undefined
  const unsubscribe = subscribe(() => {
    dirty = true
    wake?.()
  })
  const onAbort = () => wake?.()
  signal?.addEventListener("abort", onAbort)
  try {
    while (signal?.aborted !== true) {
      if (dirty) {
        dirty = false
        const value = read()
        if (version === undefined) {
          yield value
          continue
        }
        const current = version.versionOf(value)
        if (current === lastVersion) continue
        lastVersion = current
        yield version.withVersion(value, current)
        continue
      }
      await new Promise<void>((resolve) => {
        wake = resolve
      })
      wake = undefined
    }
  } finally {
    unsubscribe()
    signal?.removeEventListener("abort", onAbort)
  }
}
