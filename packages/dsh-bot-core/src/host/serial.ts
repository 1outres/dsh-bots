export interface KeyedSerial<K> {
  run<T>(key: K, work: () => Promise<T>): Promise<T>
  pending(key: K): Promise<void> | undefined
}

interface Line {
  tail: Promise<void>
  waiting: number
}

export function createKeyedSerial<K>(): KeyedSerial<K> {
  const lines = new Map<K, Line>()
  const finish = (key: K, line: Line) => {
    line.waiting -= 1
    if (line.waiting === 0 && lines.get(key) === line) lines.delete(key)
  }
  return {
    run<T>(key: K, work: () => Promise<T>): Promise<T> {
      const line = lines.get(key) ?? { tail: Promise.resolve(), waiting: 0 }
      lines.set(key, line)
      line.waiting += 1
      const next = line.tail.then(work)
      line.tail = next.then(
        () => finish(key, line),
        () => finish(key, line),
      )
      return next
    },
    pending: (key) => lines.get(key)?.tail,
  }
}
