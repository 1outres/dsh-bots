declare const deps: {
  pendingRemovals: { put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<unknown> }
}

export async function forget(id: string, record: unknown) {
  await deps.pendingRemovals.put(id, record)
  await deps.pendingRemovals.delete(id)
}
