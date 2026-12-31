import type { AdmissionRequest } from "@loutres/dsh-connectors/contract"
import { describe, expect, it, vi } from "vitest"
import type { EnvironmentSpecRecord } from "../src/host/environment-spec/domain"
import { createEnvironmentSpecStore } from "../src/host/environment-spec/store"
import {
  connectorMinimumNeeds,
  createBotAdmission,
  createConnectorMinimums,
  createConnectorTraffic,
} from "../src/host/target/admission"
import {
  DEFAULT_BOT_ENVIRONMENT_SPEC,
  environmentCapacityShortfallText,
  environmentSpecProblems,
  initialEnvironmentSpec,
  parseEnvironmentSpec,
} from "../src/shared/environment"
import { memoryTable } from "./channels-support"
import { TEST_CAPACITY } from "./support/environment"
import { writeQueue } from "./support/storage"

function setup() {
  const specs = createEnvironmentSpecStore({
    records: memoryTable<EnvironmentSpecRecord>(),
    queue: writeQueue(),
    needs: () => [],
    now: () => 1,
  })
  return { specs }
}

const DIRECT_ONLY = {
  traffic: createConnectorTraffic(),
  hostTrafficRefusal: () => undefined,
}

describe("a bot's environment spec", () => {
  it("is the one a new bot was created with, and what its environment ran with for a bot stored before specs", async () => {
    const { specs } = setup()
    await specs.create("new", DEFAULT_BOT_ENVIRONMENT_SPEC)
    expect(specs.get("new")).toEqual(DEFAULT_BOT_ENVIRONMENT_SPEC)
    await expect(specs.create("new", DEFAULT_BOT_ENVIRONMENT_SPEC)).rejects.toThrow(
      "already has a spec",
    )
    const kept = { cpus: 2, memoryMiB: 3072, diskGiB: 10 }
    await specs.adopt("old", { origin: "inspected", spec: kept })
    await specs.adopt("old", { origin: "inspected", spec: DEFAULT_BOT_ENVIRONMENT_SPEC })
    expect(specs.get("old")).toEqual(kept)
    await specs.adopt("vmless", { origin: "default", spec: DEFAULT_BOT_ENVIRONMENT_SPEC })
    expect(specs.get("vmless")).toEqual(DEFAULT_BOT_ENVIRONMENT_SPEC)
  })

  it("checks only the keys that change: the range, its step, and a disk that only grows", () => {
    const current = { cpus: 2, memoryMiB: 3072, diskGiB: 10 }
    expect(environmentSpecProblems(current, current, TEST_CAPACITY, [])).toEqual([])
    const outside = { cpus: 2, memoryMiB: 3072, diskGiB: 100 }
    expect(environmentSpecProblems(outside, outside, TEST_CAPACITY, [])).toEqual([])
    expect(
      environmentSpecProblems(current, { cpus: 9, memoryMiB: 3000, diskGiB: 9 }, TEST_CAPACITY, []),
    ).toEqual([
      { kind: "range", key: "cpus", range: TEST_CAPACITY.cpus },
      { kind: "range", key: "memoryMiB", range: TEST_CAPACITY.memoryMiB },
      { kind: "range", key: "diskGiB", range: TEST_CAPACITY.diskGiB },
    ])
    expect(
      environmentSpecProblems({ ...current, diskGiB: 20 }, current, TEST_CAPACITY, []),
    ).toEqual([{ kind: "shrink", key: "diskGiB", current: 20 }])
  })

  it("starts a new bot at the default within the capacity, never below what its connectors need", () => {
    const roomy = {
      cpus: { min: 1, max: 16, step: 1 },
      memoryMiB: { min: 1024, max: 24576, step: 512 },
      diskGiB: { min: 10, max: 400, step: 1, growOnly: true },
    } as const
    expect(initialEnvironmentSpec(roomy, [])).toEqual({
      ok: true,
      spec: DEFAULT_BOT_ENVIRONMENT_SPEC,
    })
    const small = {
      cpus: { min: 1, max: 2, step: 1 },
      memoryMiB: { min: 1024, max: 4700, step: 512 },
      diskGiB: { min: 10, max: 15, step: 1, growOnly: true },
    } as const
    const desktop = { connector: "Desktop", minimum: { memoryMiB: 4096 } }
    expect(initialEnvironmentSpec(small, [desktop])).toEqual({
      ok: true,
      spec: { cpus: 2, memoryMiB: 4608, diskGiB: 15 },
    })
    const tiny = { ...small, memoryMiB: { min: 1024, max: 3072, step: 512 } }
    expect(initialEnvironmentSpec(tiny, [])).toEqual({
      ok: true,
      spec: { cpus: 2, memoryMiB: 3072, diskGiB: 15 },
    })
    const refused = initialEnvironmentSpec(tiny, [desktop])
    expect(refused).toEqual({
      ok: false,
      shortfalls: [{ key: "memoryMiB", need: 4096, available: 3072, connectors: ["Desktop"] }],
    })
    expect(refused.ok ? [] : refused.shortfalls.map(environmentCapacityShortfallText)).toEqual([
      "Desktop needs 4 GiB of memory, but this Host can give a bot's VM at most 3 GiB",
    ])
    const none = { ...small, memoryMiB: { min: 1024, max: 768, step: 512 } }
    const nothing = initialEnvironmentSpec(none, [])
    expect(nothing).toEqual({
      ok: false,
      shortfalls: [{ key: "memoryMiB", need: 1024, available: 512, connectors: [] }],
    })
    expect(nothing.ok ? [] : nothing.shortfalls.map(environmentCapacityShortfallText)).toEqual([
      "this Host cannot give a bot's VM the 1 GiB of memory it needs at least (at most 512 MiB)",
    ])
  })

  it("reads a spec from outside only with every key a positive integer", () => {
    expect(parseEnvironmentSpec({ cpus: 4, memoryMiB: 6144, diskGiB: 20 })).toEqual(
      DEFAULT_BOT_ENVIRONMENT_SPEC,
    )
    expect(() => parseEnvironmentSpec({ cpus: 4, memoryMiB: 6144 })).toThrow("diskGiB")
    expect(() => parseEnvironmentSpec({ cpus: 1.5, memoryMiB: 6144, diskGiB: 20 })).toThrow("cpus")
    expect(() => parseEnvironmentSpec({ cpus: 0, memoryMiB: 6144, diskGiB: 20 })).toThrow("cpus")
    expect(() => parseEnvironmentSpec(null)).toThrow("object")
  })
})

describe("a bot's VM minimums of the connector platform", () => {
  const request: AdmissionRequest = {
    target: { kind: "bot", id: "solo" },
    entry: {
      id: "entry-1",
      source: "catalog",
      connector: "desktop",
      scope: { kind: "target", target: { kind: "bot", id: "solo" } },
    },
    connector: "desktop",
    capabilities: [],
  }

  it("keeps the minimum of each connector and forgets it when its row is gone", () => {
    const minimums = createConnectorMinimums()
    const changed = vi.fn()
    minimums.subscribe(changed)
    const dispose = minimums.register("desktop", { cpus: 2, memoryMiB: 4096 })
    expect(minimums.get("desktop")).toEqual({ cpus: 2, memoryMiB: 4096 })
    expect(
      connectorMinimumNeeds(
        minimums.list(),
        (id) => id === "desktop",
        () => "Desktop",
      ),
    ).toEqual([{ connector: "Desktop", minimum: { cpus: 2, memoryMiB: 4096 } }])
    expect(
      connectorMinimumNeeds(
        minimums.list(),
        () => false,
        () => "Desktop",
      ),
    ).toEqual([])
    expect(() => minimums.register("desktop", { cpus: 4 })).toThrow("already has a minimum")
    dispose()
    expect(minimums.get("desktop")).toBeUndefined()
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it("refuses to lower the VM below a minimum a connector needs", async () => {
    const minimums = createConnectorMinimums()
    minimums.register("desktop", { memoryMiB: 4096 })
    const specs = createEnvironmentSpecStore({
      records: memoryTable<EnvironmentSpecRecord>(),
      queue: writeQueue(),
      needs: () =>
        connectorMinimumNeeds(
          minimums.list(),
          () => true,
          () => "Desktop",
        ),
      now: () => 1,
    })
    await specs.adopt("solo", {
      origin: "inspected",
      spec: { cpus: 2, memoryMiB: 6144, diskGiB: 10 },
    })
    await expect(
      specs.configure("solo", { cpus: 2, memoryMiB: 3072, diskGiB: 10 }, TEST_CAPACITY),
    ).rejects.toThrow("Desktop needs 4 GiB of memory or more")
    await expect(
      specs.configure("solo", { cpus: 2, memoryMiB: 4096, diskGiB: 10 }, TEST_CAPACITY),
    ).resolves.toEqual({ cpus: 2, memoryMiB: 4096, diskGiB: 10 })
  })

  it("admits a connector only when the VM spec gives it its minimum", async () => {
    const minimums = createConnectorMinimums()
    minimums.register("desktop", { memoryMiB: 4096 })
    const admission = createBotAdmission({
      minimums,
      spec: () => ({ cpus: 2, memoryMiB: 3072, diskGiB: 10 }),
      connectorName: () => "Desktop",
      ...DIRECT_ONLY,
    })
    expect(admission(request)).toEqual({
      admitted: false,
      reason: {
        en: "Desktop needs 4 GiB of memory or more: raise it on the bot's VM page first",
      },
    })
    expect(
      createBotAdmission({
        minimums,
        spec: () => ({ cpus: 2, memoryMiB: 4096, diskGiB: 10 }),
        connectorName: () => "Desktop",
        ...DIRECT_ONLY,
      })(request),
    ).toEqual({ admitted: true })
    expect(
      createBotAdmission({
        minimums,
        spec: () => undefined,
        connectorName: () => "Desktop",
        ...DIRECT_ONLY,
      })(request),
    ).toEqual({
      admitted: false,
      reason: {
        en: "Desktop cannot be turned on yet: the bot's VM spec is read once its environment is ready",
      },
    })
    expect(
      createBotAdmission({
        minimums,
        spec: () => ({ cpus: 2, memoryMiB: 1024, diskGiB: 10 }),
        connectorName: () => "Desktop",
        ...DIRECT_ONLY,
      })({ ...request, connector: "other" }),
    ).toEqual({ admitted: true })
  })
})

describe("the connectors of a bot behind an exit", () => {
  const request = (connector: string) => ({
    target: { kind: "bot" as const, id: "a1" },
    entry: {} as never,
    connector,
    capabilities: [],
  })

  it("are only those that said their traffic leaves from the bot's environment", () => {
    const traffic = createConnectorTraffic()
    const admission = createBotAdmission({
      minimums: createConnectorMinimums(),
      traffic,
      spec: () => undefined,
      connectorName: (id) => id,
      hostTrafficRefusal: () => "the bot uses a VPN exit",
    })
    const refused = {
      admitted: false,
      reason: { en: "desktop reaches the network from the DSH Host: the bot uses a VPN exit" },
    }
    expect(admission(request("desktop"))).toEqual(refused)
    let changes = 0
    traffic.subscribe(() => {
      changes += 1
    })
    const off = traffic.register("desktop", "environment")
    expect(admission(request("desktop"))).toEqual({ admitted: true })
    expect(() => traffic.register("desktop", "environment")).toThrow(/already/)
    off()
    expect(admission(request("desktop"))).toEqual(refused)
    expect(changes).toBe(2)
  })
})
