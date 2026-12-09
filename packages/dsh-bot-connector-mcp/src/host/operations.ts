export interface McpOperationLock {
  run<T>(operation: () => Promise<T>): Promise<T>
}

const ignore = () => {}

export function createOperationLock(): McpOperationLock {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run(operation) {
      const next = tail.then(operation, operation)
      tail = next.then(ignore, ignore)
      return next
    },
  }
}
