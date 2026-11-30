import type { BotTable } from "../../../../packages/dsh-bot-core/src/host/registry"
import type { SpaceBlobIo } from "../../../../packages/dsh-bot-core/src/host/spaces/blobs"
import type {
  OperationLock,
  WriteQueue,
} from "../../../../packages/dsh-bot-core/src/host/storage/lifetime"

declare const deps: {
  readonly queue: WriteQueue
  readonly lock: OperationLock
  readonly table: BotTable<string>
  readonly io: SpaceBlobIo
}

const store = async (key: string, value: string) => {
  await deps.table.put(key, value)
}

const view = (key: string) => ({ key, value: deps.table.get(key) })

export const save = (key: string, value: string) =>
  deps.queue.run(async () => {
    if (deps.table.get(key) === value) return view(key)
    await store(key, value)
    await deps.io.write(key, new Uint8Array())
    return view(key)
  })

const write = async <T>(job: () => Promise<T>) => {
  const result = await deps.queue.run(job)
  return result
}

export const wrapped = (key: string) =>
  write(async () => {
    await deps.table.put(key, "y")
  })

const locked = <T>(job: () => Promise<T>) => deps.lock.run(() => deps.queue.run(job))

export const behindLock = (key: string) => locked(() => deps.table.delete(key))

export const plain = (key: string) => deps.queue.run(() => deps.table.put(key, "x"))

const other = { run: async (work: () => Promise<void>) => work() }

export const notAQueue = (key: string) => other.run(async () => fetch(key).then(() => {}))
