import { existsSync, readFileSync, statSync } from "node:fs"
import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import type { AnyConnectorDefinition, ConnectorHub } from "@loutres/dsh-connectors/contract"
import { afterEach, describe, expect, it, vi } from "vitest"
import { phoneBots } from "../../src/connector-phone/host/bots"
import { createTicker } from "../../src/connector-phone/host/ticker"
import { apply, Config } from "../../src/connector-phone/index"
import { withTemporaryApk } from "../../src/connector-phone/node/files"
import { VAULT_KIT } from "../connector-android/support"
import { fakeExits, P1 } from "./support"

describe("which bots have the phone connector on", () => {
  const hub = (entries: readonly object[]) =>
    ({
      targets: () => [{ kind: "bot", id: "b1", title: "Ada" }],
      entries: { resolve: () => ({ entries }) },
    }) as unknown as ConnectorHub
  const bot = {
    bots: () => [{ id: "b1", name: "Ada" }],
    botIds: () => ["b1", "b2"],
  } as unknown as Bot

  it("follows the entries of the connector platform", () => {
    const entry = { entry: { connector: "phone" }, active: true }
    expect(phoneBots(bot, hub([entry])).on("b1")).toBe(true)
    expect(phoneBots(bot, hub([{ ...entry, active: false }])).on("b1")).toBe(false)
    expect(phoneBots(bot, hub([{ ...entry, entry: { connector: "android" } }])).on("b1")).toBe(
      false,
    )
    expect(phoneBots(bot, hub([entry])).on("gone")).toBe(false)
  })

  it("lists every bot DSH still has, also one that is not shown yet", () => {
    expect(phoneBots(bot, hub([])).list()).toEqual([
      { id: "b1", name: "Ada" },
      { id: "b2", name: "b2" },
    ])
  })
})

describe("the ticker", () => {
  it("runs again after a while, at once when poked, and never twice at a time", async () => {
    const later: (() => void)[] = []
    let runs = 0
    let finish: () => void = () => {}
    const warnings: string[] = []
    const ticker = createTicker({
      everyMs: 30_000,
      work: () => {
        runs += 1
        return new Promise<void>((resolve, reject) => {
          finish = runs === 2 ? () => reject(new Error("lost")) : resolve
        })
      },
      later: (_ms, work) => {
        later.push(work)
        return () => later.splice(later.indexOf(work), 1)
      },
      warn: (message) => warnings.push(message),
    })
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    ticker.poke()
    ticker.poke()
    ticker.poke()
    expect(runs).toBe(1)
    finish()
    await turn()
    expect(runs).toBe(2)
    finish()
    await turn()
    expect(warnings).toEqual([expect.stringContaining("lost")])
    expect(later).toHaveLength(1)
    later[0]?.()
    expect(runs).toBe(3)
    ticker.stop()
    finish()
    await turn()
    expect(runs).toBe(3)
    ticker.poke()
    expect(runs).toBe(3)
  })
})

describe("a temporary .apk", () => {
  it("is the user's alone and gone afterwards", async () => {
    let seen = ""
    const answer = await withTemporaryApk(new Uint8Array([1, 2]), async (path) => {
      seen = path
      expect([...readFileSync(path)]).toEqual([1, 2])
      expect(statSync(path).mode & 0o777).toBe(0o600)
      return 5
    })
    expect(answer).toBe(5)
    expect(seen).toMatch(/\.apk$/)
    expect(existsSync(seen)).toBe(false)
    await expect(
      withTemporaryApk(new Uint8Array([1]), async (path) => {
        seen = path
        throw new Error("refused")
      }),
    ).rejects.toThrow("refused")
    expect(existsSync(seen)).toBe(false)
  })
})

describe("the phone row", () => {
  const contexts: Context[] = []
  afterEach(async () => {
    for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  })

  function mount(contract = "0.4.0") {
    const ctx = new Context()
    contexts.push(ctx)
    const registered: AnyConnectorDefinition[] = []
    const close = vi.fn(async () => {})
    const rows = new Map<string, unknown>()
    const traffic: string[] = []
    ctx.provide("bot", {
      exitPhones: () => fakeExits().phones,
      registerConnectorTraffic: (id: string, from: string) => {
        traffic.push(`${id} ${from}`)
        return () => {}
      },
      vaultKit: () => VAULT_KIT,
      bots: () => [],
      botIds: () => [],
      onPresetChange: () => () => {},
    } as unknown as Bot)
    ctx.provide("connectorHub", {
      contract,
      targets: () => [],
      entries: { subscribe: () => () => {} },
      registerConnector: (definition: AnyConnectorDefinition) => {
        registered.push(definition)
        return () => {}
      },
    } as unknown as ConnectorHub)
    ctx.provide("storageDomain", {
      open: async () => ({
        table: () => ({
          get: (key: string) => rows.get(key),
          put: async (key: string, value: unknown) => {
            rows.set(key, value)
          },
        }),
        close,
      }),
    } as never)
    return { ctx, registered, rows, close, traffic }
  }

  it("needs no phone to load, and registers the connector", async () => {
    const { ctx, registered, traffic } = mount()
    await apply(ctx, Config({} as never))
    expect(registered.map((definition) => definition.id)).toEqual(["phone"])
    expect(traffic).toEqual(["phone phone"])
    expect(Config({} as never)).toEqual({ adb: "adb", python: "python3", phones: [] })
  })

  it("puts the phones of the settings into the pool", async () => {
    const { ctx, rows } = mount()
    await apply(
      ctx,
      Config({ adb: "/nonexistent/adb", python: "/nonexistent/python", phones: [P1] }),
    )
    await vi.waitFor(() =>
      expect(rows.get("pool")).toMatchObject({
        phones: [{ phoneId: "p1", state: { kind: "setup" } }],
      }),
    )
  })

  it("refuses wrong settings and another contract before it opens anything", async () => {
    const wrong = mount()
    await expect(apply(wrong.ctx, Config({ phones: [P1, P1] } as never))).rejects.toThrow(/same id/)
    const other = mount("0.1.0")
    await expect(apply(other.ctx, Config({} as never))).rejects.toThrow(/契約/)
    expect([...wrong.registered, ...other.registered]).toEqual([])
  })
})
