declare const deps: {
  undeliveredRecords: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
}

export async function store(key: string, value: unknown) {
  await deps.undeliveredRecords.put(key, value)
  await deps.undeliveredRecords.delete(key)
}
