import { UNIT_NAME_RE } from "@deepseek-ai/dsh-storage"
import { describe, expect, it } from "vitest"
import { PHONE_DOMAIN, type Pool } from "../../src/connector-phone/host/pool/domain"
import { openPoolStore } from "../../src/connector-phone/host/pool/store"

function table(initial?: Pool) {
  const rows = new Map<string, Pool>(initial === undefined ? [] : [["pool", initial]])
  const puts: Pool[] = []
  let failure: Error | undefined
  return {
    rows,
    puts,
    fail: (error: Error | undefined) => {
      failure = error
    },
    records: {
      get: (key: string) => rows.get(key),
      async put(key: string, value: Pool) {
        await Promise.resolve()
        if (failure !== undefined) throw failure
        PHONE_DOMAIN.tables.pool.valueSchema.parse(value)
        puts.push(value)
        rows.set(key, value)
      },
    },
  }
}
const deps = { now: () => 5, newMark: () => "m1" }

describe("the stored pool", () => {
  it("uses names that DSH storage accepts", () => {
    const names = [PHONE_DOMAIN.name, ...Object.keys(PHONE_DOMAIN.tables)]
    expect(names.filter((name) => !UNIT_NAME_RE.test(name))).toEqual([])
  })

  it("applies changes one after another, stores each and tells its listeners", async () => {
    const { records, rows, puts } = table()
    const store = openPoolStore(records, deps)
    let told = 0
    const off = store.subscribe(() => told++)
    await Promise.all([
      store.apply({ type: "enlist", phones: [{ phoneId: "p1", serial: "S1" }] }),
      store.apply({ type: "request", botId: "b1", reason: "x" }),
      store.apply({ type: "ready", phoneId: "p1", androidId: "a1" }),
    ])
    expect(store.current().phones[0]?.state).toMatchObject({ kind: "leased", botId: "b1" })
    expect(puts).toHaveLength(3)
    expect(told).toBe(3)
    off()
    expect(openPoolStore(records, deps).current()).toEqual(rows.get("pool"))
  })

  it("keeps what is stored when a change is refused or cannot be written", async () => {
    const pool = table()
    const store = openPoolStore(pool.records, deps)
    await store.apply({ type: "enlist", phones: [{ phoneId: "p1", serial: "S1" }] })
    const before = store.current()
    await expect(store.apply({ type: "release", phoneId: "p1" })).rejects.toThrow(/no bot has/)
    pool.fail(new Error("disk full"))
    await expect(store.apply({ type: "request", botId: "b1", reason: "x" })).rejects.toThrow(
      "disk full",
    )
    expect(store.current()).toBe(before)
    pool.fail(undefined)
    await store.apply({ type: "request", botId: "b1", reason: "x" })
    expect(store.current().waiting).toHaveLength(1)
  })

  it("writes and tells nothing when nothing changed", async () => {
    const { records, puts } = table()
    const store = openPoolStore(records, deps)
    await store.apply({ type: "enlist", phones: [] })
    await store.apply({ type: "forget-bot", botId: "b9" })
    expect(puts).toEqual([])
  })
})
