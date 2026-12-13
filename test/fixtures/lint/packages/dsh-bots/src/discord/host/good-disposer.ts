declare const ctx: { effect(setup: () => unknown, label?: string): void }
declare const domain: { close(): Promise<void> }
declare const timers: Set<number>

ctx.effect(() => () => domain.close(), "storage domain")
ctx.effect(() => {
  return async () => {
    timers.clear()
    await domain.close()
  }
})
