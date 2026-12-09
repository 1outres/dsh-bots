declare const servers: {
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
}

declare const mcpServers: {
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
}

export async function store(id: string, value: unknown) {
  await servers.put(id, value)
  await servers.delete(id)
  await mcpServers.put(id, value)
  await mcpServers.delete(id)
}
