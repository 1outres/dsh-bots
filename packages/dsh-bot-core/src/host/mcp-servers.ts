import type { McpServersBackend } from "../shared/mcp-servers"

export interface McpServersProvider {
  register(backend: McpServersBackend): () => void
  current(): McpServersBackend | undefined
  subscribe(listener: () => void): () => void
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createMcpServersProvider(warn: (message: string) => void): McpServersProvider {
  const listeners = new Set<() => void>()
  let backend: McpServersBackend | undefined

  const changed = () => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        warn(`bot-core: an MCP servers listener failed: ${describe(error)}`)
      }
    }
  }

  return {
    register(next) {
      if (backend !== undefined) {
        throw new Error("MCP servers are already provided: another plugin registered them")
      }
      backend = next
      const stop = next.subscribe(changed)
      changed()
      return () => {
        if (backend !== next) return
        stop()
        backend = undefined
        changed()
      }
    },
    current: () => backend,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
