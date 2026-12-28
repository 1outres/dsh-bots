import { apply, inject, name } from "@loutres/dsh-connectors"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"

interface MemoryTable<V> {
  get(key: string): V | undefined
  entries(): IterableIterator<[string, V]>
  put(key: string, value: V): Promise<void>
  delete(key: string): Promise<unknown>
}

function memoryTable<V>(): MemoryTable<V> {
  const records = new Map<string, V>()
  return {
    get: (key) => records.get(key),
    entries: () => records.entries(),
    put: async (key, value) => {
      records.set(key, value)
    },
    delete: async (key) => records.delete(key),
  }
}

interface Domain {
  table(name: string): MemoryTable<unknown>
  close(): Promise<void>
}

interface StoredDomain {
  readonly tables: Map<string, MemoryTable<unknown>>
  readonly domain: Domain
}

export interface FixtureCredentials {
  readRecord(
    key: string,
  ): Promise<{ readonly kind: string; readonly payload?: unknown } | undefined>
  modifyRecord(
    key: string,
    mutate: () => Promise<{ kind: "grant"; payload: object } | undefined>,
  ): Promise<unknown>
  deleteRecord(key: string): Promise<unknown>
}

export interface TestConnectorHub {
  readonly hub: ConnectorHub
  dispose(): Promise<void>
}

export async function connectorHubFixture(
  options: { readonly credentials?: FixtureCredentials } = {},
): Promise<TestConnectorHub> {
  const services = new Map<string, unknown>()
  const disposers: (() => unknown)[] = []
  const domains: StoredDomain[] = []
  if (options.credentials !== undefined) services.set("credentials", options.credentials)
  const ctx = {
    storageDomain: {
      async open(spec: { readonly name: string }) {
        const tables = new Map<string, MemoryTable<unknown>>()
        const domain: Domain = {
          table(tableName) {
            let found = tables.get(tableName)
            if (found === undefined) {
              found = memoryTable()
              tables.set(tableName, found)
            }
            return found
          },
          async close() {},
        }
        domains.push({ tables, domain })
        void spec
        return domain
      },
    },
    logger: { warn: () => {}, info: () => {} },
    effect(setup: () => unknown) {
      const disposer = setup()
      if (typeof disposer === "function") disposers.push(disposer as () => unknown)
      return disposer
    },
    on() {
      return () => {}
    },
    provide(serviceName: string, value: unknown) {
      services.set(serviceName, value)
    },
    get(serviceName: string) {
      return services.get(serviceName)
    },
    inject(dependencies: readonly string[] | string, callback: (scope: unknown) => void) {
      const names = typeof dependencies === "string" ? [dependencies] : dependencies
      if (names.some((dependency) => !services.has(dependency))) return
      const injected = Object.fromEntries(
        names.map((dependency) => [dependency, services.get(dependency)]),
      )
      callback({ ...ctx, ...injected })
    },
  }
  if (name !== "connector-hub" || inject[0] !== "storageDomain") {
    throw new Error("the connector platform row changed its name or injection")
  }
  await apply(ctx as never)
  const hub = services.get("connectorHub") as ConnectorHub | undefined
  if (hub === undefined) throw new Error("the connector platform provided no hub")
  return {
    hub,
    async dispose() {
      for (const dispose of [...disposers].reverse()) await dispose()
      for (const domain of domains) await domain.domain.close()
    },
  }
}
