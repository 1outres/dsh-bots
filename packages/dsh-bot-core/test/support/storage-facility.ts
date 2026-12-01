import type { KvUnit, KvUnitDescriptor } from "@deepseek-ai/dsh-storage"
import { DomainFacility } from "@deepseek-ai/dsh-storage-domain"

interface StoredUnit {
  readonly tables: Record<string, Record<string, unknown>>
  readonly backups: Record<string, unknown>
  global: unknown
}

export interface HeldWrite {
  readonly reached: Promise<void>
  release(): void
}

interface Hold extends HeldWrite {
  readonly unit: string
  readonly released: Promise<void>
  reach(): void
}

function hold(unit: string): Hold {
  let reach: () => void = () => {}
  let release: () => void = () => {}
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  return { unit, reached, released, reach: () => reach(), release: () => release() }
}

export function memoryFacility() {
  const units = new Map<string, StoredUnit>()
  const holds: Hold[] = []
  const log: string[] = []
  const stored = (name: string) => {
    let unit = units.get(name)
    if (unit === undefined) {
      unit = { tables: {}, backups: {}, global: null }
      units.set(name, unit)
    }
    return unit
  }
  const waitIfHeld = async (name: string) => {
    const index = holds.findIndex((entry) => entry.unit === name)
    if (index < 0) return
    const [entry] = holds.splice(index, 1)
    if (entry === undefined) return
    entry.reach()
    await entry.released
  }
  const open = async (descriptor: KvUnitDescriptor): Promise<KvUnit> => {
    const unit = stored(descriptor.name)
    for (const table of descriptor.tables) unit.tables[table] ??= {}
    const tableOf = (table: string) => {
      unit.tables[table] ??= {}
      return unit.tables[table]
    }
    return {
      loadAll: async () => ({ tables: structuredClone(unit.tables), global: unit.global }),
      async putRecord(table, key, value) {
        await waitIfHeld(descriptor.name)
        log.push(`put ${descriptor.name}/${table}/${key}`)
        tableOf(table)[key] = structuredClone(value)
      },
      async deleteRecord(table, key) {
        await waitIfHeld(descriptor.name)
        log.push(`delete ${descriptor.name}/${table}/${key}`)
        delete tableOf(table)[key]
      },
      async deleteRecords(table, keys) {
        await waitIfHeld(descriptor.name)
        for (const key of keys) delete tableOf(table)[key]
      },
      async backupRecord(table, key) {
        const name = `${table}/${key}.backup`
        unit.backups[name] = tableOf(table)[key]
        delete tableOf(table)[key]
        return name
      },
      async setGlobal(value) {
        await waitIfHeld(descriptor.name)
        unit.global = structuredClone(value)
      },
      async close() {
        log.push(`close ${descriptor.name}`)
      },
    }
  }
  const backend = { kv: { open }, close: async () => {} }
  const host = {
    storage: { backend: { get: () => backend } },
    emit: () => {},
    logger: { error: () => {}, warn: () => {} },
  }
  const facility = new DomainFacility(host as never, { backend: "memory", routes: {} })
  return {
    open: <D>(spec: { readonly name: string }): Promise<D> =>
      facility.open(spec as never) as unknown as Promise<D>,
    log,
    records: (unit: string, table: string) => stored(unit).tables[table] ?? {},
    backups: (unit: string) => stored(unit).backups,
    holdWrite(unit: string): HeldWrite {
      const held = hold(unit)
      holds.push(held)
      return held
    },
  }
}
