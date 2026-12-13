import type { BotTable, McpServerDefinition } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import type { McpServerRecord } from "../../src/connector-mcp/host/definition"
import { createMcpStore } from "../../src/connector-mcp/host/store"

const record = (id: string): McpServerRecord => {
  const definition: McpServerDefinition = {
    id,
    name: id,
    transport: { kind: "http", url: "https://mcp.example.com/mcp" },
    auth: { kind: "none" },
    sessions: "main",
    state: "draft",
    tools: [],
  }
  return { definition, carried: [], updatedAt: 0 }
}

const delayedTable = () => {
  const values = new Map<string, McpServerRecord>()
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const table: BotTable<McpServerRecord> = {
    get: (key) => values.get(key),
    entries: () => values.entries(),
    async put(key, value) {
      await gate
      values.set(key, value)
    },
    async delete(key) {
      values.delete(key)
    },
  }
  return { table, release }
}

describe("the store of the MCP servers", () => {
  it("waits for a stored change before it closes and refuses work after that", async () => {
    const { table, release } = delayedTable()
    const store = createMcpStore({ records: table })
    const put = store.put(record("notes"))
    let closed = false
    const close = store.close().then(() => {
      closed = true
    })
    await Promise.resolve()
    expect(closed).toBe(false)
    release()
    await put
    await close
    expect(store.get("notes")?.definition.id).toBe("notes")
    await expect(store.put(record("other"))).rejects.toThrow(/closed/)
    await expect(store.remove("notes")).rejects.toThrow(/closed/)
  })

  it("stores the changes one after the other", async () => {
    const { table, release } = delayedTable()
    const store = createMcpStore({ records: table })
    const first = store.put(record("a"))
    const second = store.put(record("b"))
    release()
    await Promise.all([first, second])
    expect(store.list().map((entry) => entry.definition.id)).toEqual(["a", "b"])
  })
})
