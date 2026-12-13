import { Context, Service } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import * as plugin from "../../src/discord/index"

function fake(name: string, body: object) {
  return class extends Service {
    constructor(ctx: Context) {
      super(ctx, name)
      Object.assign(this, body)
    }
  }
}

function storage() {
  let release: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const table = () => {
    const rows = new Map<string, unknown>()
    return {
      get: (key: string) => rows.get(key),
      entries: () => rows.entries(),
      put: async (key: string, value: unknown) => {
        rows.set(key, value)
      },
      delete: async (key: string) => rows.delete(key),
    }
  }
  const tables = new Map<string, ReturnType<typeof table>>()
  return {
    release,
    service: {
      open: async () => ({
        table: (name: string) => {
          const found = tables.get(name) ?? table()
          tables.set(name, found)
          return found
        },
        close: () => released,
      }),
    },
  }
}

describe("bot-discord unload", () => {
  it("waits for its storage domain to close", async () => {
    const ctx = new Context()
    const domains = storage()
    await ctx.plugin(fake("storageDomain", domains.service))
    await ctx.plugin(fake("bot", { botIds: () => [], registerChannel: () => () => {} }))
    const fiber = ctx.plugin(plugin)
    await fiber
    let disposed = false
    const disposing = fiber.dispose().then(() => {
      disposed = true
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(disposed).toBe(false)
    domains.release()
    await disposing
    expect(disposed).toBe(true)
  })
})
