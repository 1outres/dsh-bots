declare const ctx: { effect(setup: () => unknown, label?: string): void }
declare const domain: { close(): Promise<void> }
declare const sessions: { dispose(): Promise<void> }

ctx.effect(() => () => void domain.close(), "storage domain")
ctx.effect(() => {
  return () => {
    void sessions.dispose()
  }
})
ctx.effect(() => () => {
  domain.close()
})
const dispose = () => void domain.close()
ctx.effect(() => dispose)
