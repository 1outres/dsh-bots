interface Table {
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
}

declare const deps: { exits: Table; exitRoutes: Table; exitsMeta: Table }

export async function store(key: string, value: unknown) {
  await deps.exits.put(key, value)
  await deps.exitRoutes.delete(key)
  await deps.exitsMeta.put(key, value)
}
