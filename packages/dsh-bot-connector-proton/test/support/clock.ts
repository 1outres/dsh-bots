export interface ManualClock {
  now(): number
  later(work: () => void, ms: number): () => void
  advance(ms: number): Promise<void>
  pending(): number
}

export const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

export function manualClock(start = 0): ManualClock {
  let now = start
  let next = 0
  const timers = new Map<number, { readonly at: number; readonly work: () => void }>()
  return {
    now: () => now,
    later(work, ms) {
      const id = ++next
      timers.set(id, { at: now + ms, work })
      return () => void timers.delete(id)
    },
    async advance(ms) {
      const until = now + ms
      for (;;) {
        await settle()
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
        if (due === undefined) break
        timers.delete(due[0])
        now = due[1].at
        due[1].work()
      }
      now = until
      await settle()
    },
    pending: () => timers.size,
  }
}
