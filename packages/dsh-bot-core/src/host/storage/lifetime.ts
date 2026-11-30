export class StorageClosedError extends Error {
  override readonly name = "StorageClosedError"

  constructor() {
    super("bot-core is unloading, so its storage takes no more work")
  }
}

export const storageClosed = (error: unknown): boolean => error instanceof StorageClosedError

export const unexpectedFailures = (results: readonly PromiseSettledResult<unknown>[]): unknown[] =>
  results.flatMap((result) =>
    result.status === "rejected" && !storageClosed(result.reason) ? [result.reason] : [],
  )

export interface ClosableDomain {
  close(): Promise<void>
}

export interface WriteQueue {
  run<T>(job: () => Promise<T>): Promise<T>
}

export interface OperationLock {
  run<T>(operation: () => Promise<T>): Promise<T>
}

export interface StorageLifetime {
  open<D extends ClosableDomain>(open: () => Promise<D>): Promise<D>
  queue(): WriteQueue
  lock(): OperationLock
  close(): Promise<void>
}

interface Chain {
  push<T>(work: () => Promise<T>): Promise<T>
  idle(): Promise<void>
}

const ignore = () => {}

function createChain(): Chain {
  let tail: Promise<void> = Promise.resolve()
  return {
    push<T>(work: () => Promise<T>): Promise<T> {
      const next = tail.then(work)
      tail = next.then(ignore, ignore)
      return next
    },
    idle: () => tail,
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createStorageLifetime(): StorageLifetime {
  const domains: ClosableDomain[] = []
  const opening = new Set<Promise<unknown>>()
  const queues: Chain[] = []
  let closing: Promise<void> | undefined

  const refuse = () => {
    if (closing !== undefined) throw new StorageClosedError()
  }

  const closeAll = async () => {
    await Promise.all(queues.map((queue) => queue.idle()))
    await Promise.allSettled([...opening])
    const results = await Promise.allSettled(domains.map(async (domain) => domain.close()))
    const failures = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    )
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `could not close ${failures.length} of ${domains.length} storage domains: ${failures.map(describe).join("; ")}`,
      )
    }
  }

  return {
    async open(open) {
      refuse()
      const opened = open().then((domain) => {
        domains.push(domain)
        return domain
      })
      opening.add(opened)
      try {
        const domain = await opened
        refuse()
        return domain
      } finally {
        opening.delete(opened)
      }
    },
    queue() {
      refuse()
      const chain = createChain()
      queues.push(chain)
      return {
        run: (job) =>
          closing === undefined ? chain.push(job) : Promise.reject(new StorageClosedError()),
      }
    },
    lock() {
      refuse()
      const chain = createChain()
      return {
        run: (operation) =>
          chain.push(async () => {
            refuse()
            return operation()
          }),
      }
    },
    close() {
      closing ??= closeAll()
      return closing
    },
  }
}
