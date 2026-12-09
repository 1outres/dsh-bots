import type { BotTable } from "@1outres/dsh-bot-core"
import type { McpServerRecord } from "./definition"

export interface McpStore {
  get(id: string): McpServerRecord | undefined
  list(): readonly McpServerRecord[]
  put(record: McpServerRecord): Promise<void>
  remove(id: string): Promise<void>
  subscribe(listener: () => void): () => void
  close(): Promise<void>
}

export interface McpStoreDeps {
  readonly records: BotTable<McpServerRecord>
}

const CLOSED_TEXT = "the MCP servers store is closed"

const ignore = () => {}

export function createMcpStore(deps: McpStoreDeps): McpStore {
  const listeners = new Set<() => void>()
  let tail: Promise<unknown> = Promise.resolve()
  let closing: Promise<void> | undefined

  const serial = <T>(job: () => Promise<T>): Promise<T> => {
    if (closing !== undefined) return Promise.reject(new Error(CLOSED_TEXT))
    const next = tail.then(job, job)
    tail = next.then(ignore, ignore)
    return next
  }

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  return {
    get: (id) => deps.records.get(id),
    list: () =>
      [...deps.records.entries()]
        .map(([, record]) => record)
        .sort((left, right) => left.definition.id.localeCompare(right.definition.id)),
    put: (record) =>
      serial(async () => {
        await deps.records.put(record.definition.id, record)
        notify()
      }),
    remove: (id) =>
      serial(async () => {
        await deps.records.delete(id)
        notify()
      }),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
      closing ??= tail.then(ignore, ignore)
      return closing
    },
  }
}
