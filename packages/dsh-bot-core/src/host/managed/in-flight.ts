export interface InFlight {
  during<T>(key: string, run: () => Promise<T>): Promise<T>
  has(key: string): boolean
}

export function createInFlight(): InFlight {
  const running = new Map<string, number>()
  return {
    async during(key, run) {
      const before = running.get(key)
      running.set(key, before === undefined ? 1 : before + 1)
      try {
        return await run()
      } finally {
        const held = running.get(key)
        if (held === undefined || held <= 1) running.delete(key)
        else running.set(key, held - 1)
      }
    },
    has: (key) => running.has(key),
  }
}
