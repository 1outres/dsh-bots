import { describe, expect, it } from "vitest"
import type { BotFastModeBackend } from "../src/fast-mode-contract"
import { createFastModeBackendCatalog } from "../src/host/fast-mode/catalog"
import {
  createFastMode,
  type FastModeModel,
  fastModeListingText,
  fastModeRefusalText,
} from "../src/host/managed/fast-mode"
import type { BotModelChoice } from "../src/shared/models"

function backend(
  provider: string,
  options: {
    readonly supports?: (model: string) => Promise<boolean>
    readonly on?: readonly string[]
  } = {},
) {
  const on = new Set(options.on ?? [])
  const sets: [string, boolean][] = []
  const asked: string[] = []
  const value: BotFastModeBackend = {
    provider,
    supports: async (model) => {
      asked.push(model)
      return options.supports === undefined ? true : options.supports(model)
    },
    enabled: (sessionId) => on.has(sessionId),
    setEnabled: async (sessionId, enabled) => {
      sets.push([sessionId, enabled])
      if (enabled) on.add(sessionId)
      else on.delete(sessionId)
    },
  }
  return { value, on, sets, asked }
}

function fastModeFor(
  options: {
    readonly allowed?: (botId: string) => boolean
    readonly backends?: readonly BotFastModeBackend[]
    readonly defaultSelection?: { readonly provider: string; readonly model: string }
  } = {},
) {
  const backends = [...(options.backends ?? [])]
  const defaultSelection = options.defaultSelection ?? { provider: "p", model: "m" }
  const fastMode = createFastMode({
    allowed: options.allowed ?? (() => true),
    defaultModel: () => defaultSelection,
    backend: (provider) => backends.find((each) => each.provider === provider),
    backends: () => backends,
  })
  return { fastMode, backends }
}

const known = (provider = "p", model = "m"): FastModeModel => ({
  kind: "known",
  selection: { provider, model },
})

describe("the fast mode backend catalog", () => {
  it("registers one backend per provider and disposes it once, however often the disposer is called", () => {
    const catalog = createFastModeBackendCatalog()
    const first = backend("p").value
    const dispose = catalog.register(first)
    expect(catalog.get("p")).toBe(first)
    expect(catalog.list()).toEqual([first])
    expect(() => catalog.register(backend("p").value)).toThrow("already registered")
    dispose()
    dispose()
    expect(catalog.get("p")).toBeUndefined()
    const second = backend("p").value
    catalog.register(second)
    expect(catalog.get("p")).toBe(second)
  })

  it("keeps a newer registration when an older disposer runs", () => {
    const catalog = createFastModeBackendCatalog()
    const dispose = catalog.register(backend("p").value)
    dispose()
    const second = backend("p").value
    catalog.register(second)
    dispose()
    expect(catalog.get("p")).toBe(second)
  })

  it("refuses an empty provider and missing functions", () => {
    const catalog = createFastModeBackendCatalog()
    for (const bad of [
      backend("").value,
      backend("   ").value,
      { ...backend("p").value, supports: undefined } as unknown as BotFastModeBackend,
      { ...backend("p").value, enabled: undefined } as unknown as BotFastModeBackend,
      { ...backend("p").value, setEnabled: undefined } as unknown as BotFastModeBackend,
    ]) {
      expect(() => catalog.register(bad)).toThrow()
    }
    expect(catalog.list()).toEqual([])
  })
})

describe("deciding on fast mode", () => {
  it("uses the session's next model, DSH's default when none is recorded, and no model without the projection", () => {
    const { fastMode } = fastModeFor({ defaultSelection: { provider: "d", model: "default" } })
    expect(
      fastMode.sessionModel({
        modelSelection: {
          lastUsed: { provider: "p", model: "last" },
          next: { provider: "p", model: "next" },
        },
      }),
    ).toEqual({ kind: "known", selection: { provider: "p", model: "next" } })
    expect(
      fastMode.sessionModel({
        modelSelection: { lastUsed: { provider: "p", model: "last" }, next: null },
      }),
    ).toEqual({ kind: "known", selection: { provider: "d", model: "default" } })
    expect(fastMode.sessionModel({})).toMatchObject({ kind: "unknown" })
    expect(fastMode.choiceModel({ kind: "profile-default" })).toEqual({
      kind: "known",
      selection: { provider: "d", model: "default" },
    })
    expect(fastMode.choiceModel({ kind: "fixed", provider: "p", model: "m" })).toEqual(
      known("p", "m"),
    )
  })

  it("checks permission, the model, the backend and support, in that order", async () => {
    const p = backend("p", { supports: async () => false })
    const denied = fastModeFor({ allowed: () => false, backends: [p.value] })
    expect(await denied.fastMode.plan("a", known())).toEqual({
      kind: "refused",
      reason: { kind: "not-allowed" },
    })
    expect(p.asked).toEqual([])
    const registered = fastModeFor({ backends: [p.value] })
    expect(await registered.fastMode.plan("a", { kind: "unknown", reason: "no model" })).toEqual({
      kind: "refused",
      reason: { kind: "model-unknown", reason: "no model" },
    })
    expect(p.asked).toEqual([])
    expect(await registered.fastMode.plan("a", known("gone", "m"))).toEqual({
      kind: "refused",
      reason: { kind: "provider-missing", provider: "gone" },
    })
    expect(await registered.fastMode.plan("a", known())).toEqual({
      kind: "refused",
      reason: { kind: "unsupported", provider: "p", model: "m" },
    })
    expect(p.sets).toEqual([])
  })

  it("reports a support check that rejects as not checked, not as unsupported", async () => {
    const broken = backend("p", {
      supports: async () => {
        throw new Error("down")
      },
    })
    const { fastMode } = fastModeFor({ backends: [broken.value] })
    const outcome = await fastMode.plan("a", known())
    expect(outcome).toEqual({
      kind: "refused",
      reason: { kind: "unchecked", provider: "p", model: "m", reason: "down" },
    })
    if (outcome.kind === "refused") {
      expect(fastModeRefusalText(outcome.reason)).toContain("could not be checked")
    }
    expect(broken.sets).toEqual([])
  })

  it("turns fast mode on only after a ready plan, and says when it is already on", async () => {
    const p = backend("p")
    const { fastMode } = fastModeFor({ backends: [p.value] })
    expect(await fastMode.enable("a", "s1", known())).toEqual({ kind: "changed", enabled: true })
    expect(p.sets).toEqual([["s1", true]])
    expect(p.on.has("s1")).toBe(true)
    expect(await fastMode.enable("a", "s1", known())).toEqual({
      kind: "unchanged",
      enabled: true,
    })
    expect(p.sets).toEqual([["s1", true]])
  })

  it("turns off every registered backend that has it on, with no permission or support check", async () => {
    const p1 = backend("p", {
      on: ["s1", "s2"],
      supports: async () => {
        throw new Error("must not ask")
      },
    })
    const p2 = backend("q", {
      on: ["s1"],
      supports: async () => {
        throw new Error("must not ask")
      },
    })
    const { fastMode } = fastModeFor({ allowed: () => false, backends: [p1.value, p2.value] })
    expect(await fastMode.disable("s1")).toEqual({ kind: "changed", enabled: false })
    expect(p1.on.has("s1")).toBe(false)
    expect(p2.on.has("s1")).toBe(false)
    expect(p1.on.has("s2")).toBe(true)
    expect(p1.sets).toEqual([["s1", false]])
    expect(p2.sets).toEqual([["s1", false]])
    expect(await fastMode.disable("s1")).toEqual({ kind: "unchanged", enabled: false })
    expect(p1.sets).toEqual([["s1", false]])
  })

  it("checks the permission and the backend again after an approval wait", async () => {
    const p = backend("p")
    let allowed = true
    let present = true
    const fastMode = createFastMode({
      allowed: () => allowed,
      defaultModel: () => ({ provider: "p", model: "m" }),
      backend: (provider) => (provider === "p" && present ? p.value : undefined),
      backends: () => (present ? [p.value] : []),
    })
    const plan = await fastMode.plan("a", known())
    if (plan.kind !== "ready") throw new Error("the plan was refused")
    allowed = false
    expect(fastMode.confirm("a", plan)).toEqual({
      kind: "refused",
      reason: { kind: "not-allowed" },
    })
    expect(await fastMode.apply("a", "s1", plan)).toEqual({
      kind: "refused",
      reason: { kind: "not-allowed" },
    })
    allowed = true
    present = false
    expect(fastMode.confirm("a", plan)).toEqual({
      kind: "refused",
      reason: { kind: "provider-missing", provider: "p" },
    })
    expect(p.sets).toEqual([])
  })

  it("reads the state of the current model's provider only", () => {
    const p = backend("p", { on: ["s1"] })
    const { fastMode } = fastModeFor({ backends: [p.value] })
    expect(fastMode.state("s1", known())).toBe("on")
    expect(fastMode.state("s2", known())).toBe("off")
    expect(fastMode.state("s1", known("q", "m"))).toBeUndefined()
    expect(fastMode.state("s1", { kind: "unknown", reason: "x" })).toBeUndefined()
  })

  it("lists the models with fast mode, with the reason when a check rejects", async () => {
    const p = backend("p", {
      supports: async (model) => {
        if (model === "m3") return false
        if (model === "bad") throw new Error("down")
        return true
      },
    })
    const { fastMode } = fastModeFor({ backends: [p.value] })
    const choices: BotModelChoice[] = [
      { kind: "profile-default" },
      { kind: "fixed", provider: "p", model: "m2" },
      { kind: "fixed", provider: "p", model: "m3" },
      { kind: "fixed", provider: "gone", model: "m" },
      { kind: "fixed", provider: "p", model: "bad" },
      { kind: "fixed", provider: "p", model: "m2" },
    ]
    const listing = await fastMode.listing("a", choices)
    expect(listing).toEqual({
      allowed: true,
      supported: ["profile-default", "p/m2"],
      unchecked: [{ id: "p/bad", provider: "p", reason: "down" }],
    })
    const text = fastModeListingText(listing)
    expect(text).toContain("profile-default")
    expect(text).toContain("p/m2")
    expect(text).toContain("p/bad")
    expect(text).toContain("down")
    const denied = await fastModeFor({
      allowed: () => false,
      backends: [p.value],
    }).fastMode.listing("a", choices)
    expect(denied).toEqual({ allowed: false })
    expect(fastModeListingText(denied)).toContain("owner")
  })

  it("copies fast mode to a fork when the source is on, and says why it stays off", async () => {
    const p = backend("p", { on: ["s2"] })
    const { fastMode } = fastModeFor({ backends: [p.value] })
    const source = {
      modelSelection: {
        lastUsed: null,
        next: { provider: "p", model: "m" },
      },
    }
    expect(await fastMode.copyForFork("a", "s2", "s3", async () => source)).toEqual({
      kind: "copied",
    })
    expect(p.on.has("s3")).toBe(true)
    const off = fastModeFor({ backends: [backend("p").value] })
    expect(await off.fastMode.copyForFork("a", "s2", "s3", async () => source)).toEqual({
      kind: "off",
    })
    const denied = fastModeFor({ allowed: () => false, backends: [p.value] })
    const result = await denied.fastMode.copyForFork("a", "s2", "s4", async () => source)
    expect(result.kind).toBe("off-reason")
    if (result.kind === "off-reason") expect(result.reason).toContain("owner")
    expect(p.on.has("s4")).toBe(false)
    const unreadable = await fastMode.copyForFork("a", "s2", "s5", async () => {
      throw new Error("no log")
    })
    expect(unreadable).toEqual({
      kind: "off-reason",
      reason: expect.stringContaining("no log"),
    })
    const broken = backend("p", {
      on: ["s2"],
      supports: async () => {
        throw new Error("down")
      },
    })
    const unchecked = await fastModeFor({ backends: [broken.value] }).fastMode.copyForFork(
      "a",
      "s2",
      "s6",
      async () => source,
    )
    expect(unchecked.kind).toBe("off-reason")
    if (unchecked.kind === "off-reason") expect(unchecked.reason).toContain("could not be checked")
  })

  it("says why a fork stays off when the source model is unknown but a backend has it on", async () => {
    const on = backend("p", { on: ["s2"] })
    const { fastMode } = fastModeFor({ backends: [on.value] })
    expect(await fastMode.copyForFork("a", "s2", "s3", async () => ({}))).toEqual({
      kind: "off-reason",
      reason: fastModeRefusalText({
        kind: "model-unknown",
        reason: "the session's model is not known",
      }),
    })
    const off = backend("p")
    const { fastMode: noOn } = fastModeFor({ backends: [off.value] })
    expect(await noOn.copyForFork("a", "s2", "s3", async () => ({}))).toEqual({ kind: "off" })
  })
})
