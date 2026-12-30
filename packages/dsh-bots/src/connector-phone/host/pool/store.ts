import type { Pool } from "./domain"
import { EMPTY_POOL, type PoolEvent, reducePool } from "./state"

const KEY = "pool"

export interface PoolRecords {
  get(key: string): Pool | undefined
  put(key: string, value: Pool): Promise<void>
}

export interface PoolStoreDeps {
  now(): number
  newMark(): string
}

export interface PoolStore {
  current(): Pool
  apply(event: PoolEvent): Promise<Pool>
  subscribe(listener: () => void): () => void
  settled(): Promise<void>
}

export function openPoolStore(records: PoolRecords, deps: PoolStoreDeps): PoolStore {
  const listeners = new Set<() => void>()
  let pool = records.get(KEY) ?? EMPTY_POOL
  let last: Promise<unknown> = Promise.resolve()

  const change = async (event: PoolEvent): Promise<Pool> => {
    const next = reducePool(pool, event, { now: deps.now(), newMark: deps.newMark })
    if (JSON.stringify(next) === JSON.stringify(pool)) return pool
    await records.put(KEY, next)
    pool = next
    for (const listener of [...listeners]) listener()
    return pool
  }

  return {
    current: () => pool,
    apply(event) {
      const done = last.then(() => change(event))
      last = done.catch(() => undefined)
      return done
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async settled() {
      await last
    },
  }
}
