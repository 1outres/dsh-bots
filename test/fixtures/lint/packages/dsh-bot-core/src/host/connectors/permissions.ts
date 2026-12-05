declare const deps: {
  workspacePermissions: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
}

export async function store(key: string, record: unknown) {
  await deps.workspacePermissions.put(key, record)
  await deps.workspacePermissions.delete(key)
}
