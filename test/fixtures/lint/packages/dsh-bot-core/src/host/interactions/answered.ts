declare const deps: {
  storedAnswers: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
}

export async function store(botId: string, value: unknown) {
  await deps.storedAnswers.put(botId, value)
  await deps.storedAnswers.delete(botId)
}
