import type { BotConnectorEnvironment } from "@1outres/dsh-bot-core"

export function memoryEnvironment(): BotConnectorEnvironment & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    workspace: "/home/bot/workspace",
    exec: () => Promise.reject(new Error("no exec here")),
    spawn: () => Promise.reject(new Error("no spawn here")),
    async readFile(path) {
      const data = files.get(path)
      if (data === undefined) throw new Error(`no such file ${path}`)
      return data
    },
    async writeFile(path, data) {
      files.set(path, data)
    },
  }
}
