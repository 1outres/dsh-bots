declare const deps: {
  workspaceSettings: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
}

export async function store(key: string, record: unknown) {
  await deps.workspaceSettings.put(key, record)
  await deps.workspaceSettings.delete(key)
}
