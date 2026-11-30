declare function createKeyedSerial<K>(): {
  run<T>(key: K, work: () => Promise<T>): Promise<T>
}

const lines = createKeyedSerial<string>()

export const apply = (botId: string, work: () => Promise<void>) => lines.run(botId, work)
