import type { ConnectionProviderReadiness, ManagedReadinessSource } from "@loutres/dsh-bot-core"

export interface ReadinessCell extends ManagedReadinessSource {
  set(readiness: ConnectionProviderReadiness): void
}

const same = (a: ConnectionProviderReadiness, b: ConnectionProviderReadiness) =>
  JSON.stringify(a) === JSON.stringify(b)

export function createReadinessCell(initial: ConnectionProviderReadiness): ReadinessCell {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    read: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    set(readiness) {
      if (same(current, readiness)) return
      current = readiness
      for (const listener of [...listeners]) listener()
    },
  }
}
