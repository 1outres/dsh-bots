declare const deps: {
  managedSessions: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
  relays: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
  managed: { start(key: string, value: unknown): Promise<void> }
}

export async function write(id: string, record: unknown) {
  await deps.managedSessions.put(id, record)
  await deps.managedSessions.delete(id)
  await deps.relays.put(id, record)
  await deps.relays.delete(id)
  await deps.managed.start(id, record)
}
