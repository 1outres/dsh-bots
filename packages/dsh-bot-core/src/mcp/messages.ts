export interface MessageQueue<T> {
  readonly received: AsyncIterable<T>
  push(value: T): void
  close(reason: Error): void
}

export function createMessageQueue<T>(): MessageQueue<T> {
  const values: T[] = []
  let wake: (() => void) | undefined
  let reason: Error | undefined
  const notify = () => {
    const waiting = wake
    wake = undefined
    waiting?.()
  }
  const received: AsyncIterable<T> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const value = values.shift()
        if (value !== undefined) {
          yield value
          continue
        }
        if (reason !== undefined) throw reason
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    },
  }
  return {
    received,
    push(value) {
      if (reason !== undefined) throw new Error("the message queue is closed")
      values.push(value)
      notify()
    },
    close(next) {
      if (reason !== undefined) return
      reason = next
      notify()
    },
  }
}
