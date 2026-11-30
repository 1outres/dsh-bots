import type { BotTable } from "../../../../packages/dsh-bot-core/src/host/registry"
import type {
  StorageLifetime,
  WriteQueue,
} from "../../../../packages/dsh-bot-core/src/host/storage/lifetime"

interface Store {
  put(id: string, value: string): Promise<void>
}

declare const deps: {
  readonly queue: WriteQueue
  readonly table: BotTable<string>
  readonly service: { rename(id: string): Promise<void> }
  readonly grants: Store
  readonly vault: { write(id: string, secrets: object): Promise<void> }
  later(): Promise<void>
}
declare const storage: StorageLifetime

export const service = (id: string) =>
  deps.queue.run(async () => {
    await deps.table.put(id, "x")
    await deps.service.rename(id)
  })

const job = async () => {}
export const byName = () => deps.queue.run(job)

export const network = (id: string) => deps.queue.run(() => fetch(id))

export const all = (id: string) =>
  deps.queue.run(async () => {
    await Promise.all([deps.table.put(id, "x")])
  })

export const timer = () => deps.queue.run(async () => deps.later())

const write = (job: () => Promise<void>) => deps.queue.run(job)

export const wrapped = (id: string) =>
  write(async () => {
    await deps.service.rename(id)
  })

export const store = (id: string) =>
  deps.queue.run(async () => {
    await deps.grants.put(id, "x")
    await deps.vault.write(id, {})
  })

const writes = storage.queue()

export const renamed = (id: string) =>
  writes.run(async () => {
    await deps.service.rename(id)
  })
