interface Table {
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
}

declare const deps: { readingPositions: Table }

export async function store(key: string, value: unknown) {
  await deps.readingPositions.put(key, value)
  await deps.readingPositions.delete(key)
}
