import type { BotFastModeBackend } from "../../fast-mode-contract"

export interface FastModeBackendCatalog {
  register(backend: BotFastModeBackend): () => void
  get(provider: string): BotFastModeBackend | undefined
  list(): readonly BotFastModeBackend[]
}

function checkFastModeBackend(backend: BotFastModeBackend): void {
  if (typeof backend.provider !== "string" || backend.provider.trim() === "") {
    throw new Error("a fast mode backend needs a provider id")
  }
  const what = `fast mode backend "${backend.provider}"`
  if (typeof backend.supports !== "function") throw new Error(`${what} has no supports`)
  if (typeof backend.enabled !== "function") throw new Error(`${what} has no enabled`)
  if (typeof backend.setEnabled !== "function") throw new Error(`${what} has no setEnabled`)
}

export function createFastModeBackendCatalog(): FastModeBackendCatalog {
  const backends = new Map<string, { readonly backend: BotFastModeBackend }>()
  return {
    register(backend) {
      checkFastModeBackend(backend)
      if (backends.has(backend.provider)) {
        throw new Error(`fast mode backend "${backend.provider}" is already registered`)
      }
      const record = { backend }
      backends.set(backend.provider, record)
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        if (backends.get(backend.provider) !== record) return
        backends.delete(backend.provider)
      }
    },
    get: (provider) => backends.get(provider)?.backend,
    list: () => [...backends.values()].map((record) => record.backend),
  }
}
