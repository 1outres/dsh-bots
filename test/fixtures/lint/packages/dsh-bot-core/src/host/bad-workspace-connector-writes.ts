declare const deps: {
  workspaceSettings: { put(key: string, value: unknown): Promise<void> }
  workspacePermissions: { delete(key: string): Promise<unknown> }
}

export async function write(key: string, record: unknown) {
  await deps.workspaceSettings.put(key, record)
  await deps.workspacePermissions.delete(key)
}
