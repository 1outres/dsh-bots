import { describe, expect, it } from "vitest"
import { createPresetConfigurator, PresetConfigurationError } from "../src/host/preset/configure"
import type { BotPresetSource, PresetCheck } from "../src/host/preset/realize"
import type { BotPresetState } from "../src/shared/preset"
import type { BotToolExecution } from "../src/shared/tool-execution"

interface Stored {
  name: string
  template?: string
  toolExecution: BotToolExecution
}

function setup(options: { refuse?: (source: BotPresetSource) => string | undefined } = {}) {
  const records = new Map<string, Stored>([["a", { name: "A", toolExecution: "native" }]])
  const log: string[] = []
  let prepareFailure: string | undefined
  const state = (botId: string): BotPresetState => ({
    id: `bot-${botId}`,
    ready: true,
    template: "default",
  })
  const configurator = createPresetConfigurator({
    source: (botId) => records.get(botId),
    parse: (change) => ({
      ...(change.template === undefined ? {} : { template: change.template }),
    }),
    store: async (botId, change, validate) => {
      const current = records.get(botId)
      if (current === undefined) throw new Error(`bot "${botId}" does not exist`)
      const merged = { ...current, ...change }
      validate(merged)
      records.set(botId, merged)
      log.push(`store ${JSON.stringify(change)}`)
    },
    check: (_botId, source): PresetCheck => {
      const problem = options.refuse?.(source)
      return problem === undefined ? { ok: true, hostTools: [] } : { ok: false, problem }
    },
    preview: (_botId, source) => ({
      ok: true,
      template: source.template ?? "default",
      hostTools: [],
    }),
    prepare: async (bot) => {
      log.push(`prepare ${bot.id} ${bot.toolExecution}`)
      if (prepareFailure !== undefined) throw new Error(prepareFailure)
    },
    reconcile: (botId) => log.push(`reconcile ${botId}`),
    refresh: async (botId) => {
      log.push(`refresh ${botId}`)
      return state(botId)
    },
    state,
  })
  return {
    configurator,
    records,
    log,
    failPrepare: (message: string) => {
      prepareFailure = message
    },
  }
}

describe("createPresetConfigurator", () => {
  it("prepares the environment before storing a switch to PTC, then ensures and recomposes", async () => {
    const { configurator, records, log } = setup()
    await expect(configurator.configure("a", { toolExecution: "ptc" })).resolves.toMatchObject({
      ready: true,
    })
    expect(records.get("a")?.toolExecution).toBe("ptc")
    expect(log).toEqual([
      "prepare a ptc",
      'store {"toolExecution":"ptc"}',
      "reconcile a",
      "refresh a",
    ])
  })

  it("stores nothing when the environment cannot prepare the bot for PTC", async () => {
    const { configurator, records, log, failPrepare } = setup()
    failPrepare("the bot VM has no PTC bootstrap")
    const refused = configurator.configure("a", { toolExecution: "ptc" })
    await expect(refused).rejects.toThrow(PresetConfigurationError)
    await expect(refused).rejects.toMatchObject({
      reason: "refused",
      message: "the bot VM has no PTC bootstrap",
    })
    expect(records.get("a")?.toolExecution).toBe("native")
    expect(log).toEqual(["prepare a ptc"])
  })

  it("stores nothing when the change does not compose, and asks the environment nothing", async () => {
    const { configurator, records, log } = setup({
      refuse: (source) =>
        source.toolExecution === "ptc" ? "cannot run tools through run_code programs" : undefined,
    })
    await expect(configurator.configure("a", { toolExecution: "ptc" })).rejects.toMatchObject({
      reason: "refused",
      message: "cannot run tools through run_code programs",
    })
    expect(records.get("a")?.toolExecution).toBe("native")
    expect(log).toEqual([])
  })

  it("switches back to native without asking the environment first", async () => {
    const { configurator, records, log } = setup()
    records.set("a", { name: "A", toolExecution: "ptc" })
    await configurator.configure("a", { toolExecution: "native" })
    expect(log).toEqual(['store {"toolExecution":"native"}', "reconcile a", "refresh a"])
  })

  it("asks the environment nothing when the tool execution stays", async () => {
    const { configurator, log } = setup()
    await configurator.configure("a", { template: "helper" })
    await configurator.configure("a", { toolExecution: "native" })
    expect(log.filter((line) => line.startsWith("prepare"))).toEqual([])
  })

  it("refuses an unknown bot and an unknown tool execution", async () => {
    const { configurator } = setup()
    await expect(configurator.configure("zz", { toolExecution: "ptc" })).rejects.toMatchObject({
      reason: "not-found",
    })
    await expect(
      configurator.configure("a", { toolExecution: "remote" as BotToolExecution }),
    ).rejects.toMatchObject({ reason: "invalid" })
    expect(() => configurator.preview("zz", {})).toThrow(PresetConfigurationError)
  })

  it("previews a change of the tool execution without storing or preparing", () => {
    const { configurator, records, log } = setup()
    expect(configurator.preview("a", { toolExecution: "ptc" })).toEqual({
      ok: true,
      template: "default",
      hostTools: [],
    })
    expect(records.get("a")?.toolExecution).toBe("native")
    expect(log).toEqual([])
  })
})
