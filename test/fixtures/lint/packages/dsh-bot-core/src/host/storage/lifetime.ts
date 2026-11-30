const ignore = () => {}

export function createChain() {
  let tail: Promise<void> = Promise.resolve()
  return {
    push<T>(work: () => Promise<T>): Promise<T> {
      const next = tail.then(work)
      tail = next.then(ignore, ignore)
      return next
    },
    idle: () => tail,
  }
}
