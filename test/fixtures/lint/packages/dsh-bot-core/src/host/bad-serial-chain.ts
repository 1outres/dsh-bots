let chain: Promise<unknown> = Promise.resolve()
const queues = new Map<string, Promise<unknown>>()

export function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = chain.then(work, work)
  chain = next.catch(() => {})
  return next
}

export function keyed<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(work)
  const settled = next.catch(() => undefined)
  queues.set(key, settled)
  return next
}
