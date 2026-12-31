import { Context } from "@deepseek-ai/cordis"
import {
  type AnyConnectorDefinition,
  type ConnectorHub,
  defineConnector,
  type TargetKind,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import type { BotEnvironmentTarget, BotEnvironment as RegisteredEnvironment } from "../src/contract"
import type { BotRecord } from "../src/host/domain"
import type { EnvironmentStatus } from "../src/host/environment"
import type { EnvironmentSpecRecord } from "../src/host/environment-spec/domain"
import { createEnvironmentSpecStore } from "../src/host/environment-spec/store"
import { createEnvironmentFilesKeeper } from "../src/host/files"
import type { PresetRegistration } from "../src/host/preset/realize"
import {
  type ConnectorMinimums,
  createConnectorMinimums,
  createConnectorTraffic,
} from "../src/host/target/admission"
import { createTargetEnvironmentWiring, registerBotTarget } from "../src/host/target/wiring"
import type { ExitChange } from "../src/shared/exits"
import { memoryTable } from "./channels-support"
import { connectorHubFixture } from "./support/connector-hub"
import { TEST_CAPACITY } from "./support/environment"
import { writeQueue } from "./support/storage"

const bot: TargetRef = { kind: "bot", id: "b1" }

const BOT: BotRecord = {
  name: "Bot",
  avatar: { kind: "initial", text: "B", color: "#000000" },
  createdAt: 0,
  updatedAt: 0,
}

const SMALL_SPEC = { cpus: 2, memoryMiB: 3072, diskGiB: 10 }
const ENOUGH_SPEC = { cpus: 2, memoryMiB: 4096, diskGiB: 10 }

interface TestEnvironmentService {
  fs(): unknown
  subprocess(): unknown
  tcp(): unknown
}

const ENVIRONMENT_SERVICE: TestEnvironmentService = {
  fs: () => ({}),
  subprocess: () => undefined,
  tcp: () => undefined,
}

function connector(id: string, name: string): AnyConnectorDefinition {
  return defineConnector({
    id,
    name: { en: name },
    description: { en: name },
    icon: { kind: "builtin", name: "desktop" },
    tools: [],
  })
}

function changes<Args extends unknown[] = []>() {
  const listeners = new Set<(...args: Args) => void>()
  return {
    subscribe(listener: (...args: Args) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(...args: Args) {
      for (const listener of [...listeners]) listener(...args)
    },
  }
}

function trackedSubscriptions<Args extends unknown[]>(source: {
  subscribe(listener: (...args: Args) => void): () => void
}) {
  let active = 0
  return {
    subscribe(listener: (...args: Args) => void) {
      active += 1
      const off = source.subscribe(listener)
      let closed = false
      return () => {
        if (closed) return
        closed = true
        active -= 1
        off()
      }
    },
    active: () => active,
  }
}

async function setup() {
  const platform = await connectorHubFixture()
  platform.hub.registerConnector(connector("desktop", "Desktop"))
  const ctx = new Context()
  const table = memoryTable<BotRecord>()
  await table.put("b1", BOT)
  const specs = createEnvironmentSpecStore({
    records: memoryTable<EnvironmentSpecRecord>(),
    queue: writeQueue(),
    needs: () => [],
    now: () => 1,
  })
  const minimums: ConnectorMinimums = createConnectorMinimums()
  const environmentServices = createEnvironmentFilesKeeper<TestEnvironmentService>()
  const environmentChanges = changes<[string]>()
  const realizerChanges = changes<[string]>()
  const trackedSpecs = trackedSubscriptions(specs)
  const trackedMinimums = trackedSubscriptions(minimums)
  const trackedEnvironmentServices = trackedSubscriptions(environmentServices)
  const trackedEnvironments = trackedSubscriptions(environmentChanges)
  const trackedRealizer = trackedSubscriptions(realizerChanges)
  const routeChanges = changes<[ExitChange]>()
  const trackedRoutes = trackedSubscriptions(routeChanges)
  let refusal: string | undefined
  const traffic = createConnectorTraffic()
  const environmentStatus: EnvironmentStatus = { ready: true }
  const registration: PresetRegistration = {
    revision: "revision-1",
    hostTools: [],
    toolExecution: "native",
    revisionToken: "token-1",
  }
  const environmentTarget: BotEnvironmentTarget = {
    id: "b1",
    name: "Bot",
    toolExecution: "native",
    spec: SMALL_SPEC,
    route: { route: { kind: "direct" }, releasedFrom: null, hold: null, revision: 1, updatedAt: 1 },
  }
  const environmentOf = (botId: string) => {
    const token = registration.revisionToken
    const services = environmentServices.get(botId, token)
    const fs = services?.fs()
    if (services === undefined || fs === undefined) return undefined
    return { fs, subprocess: services.subprocess(), tcp: services.tcp() }
  }
  const targetEnvironment = createTargetEnvironmentWiring({
    ctx,
    table,
    environments: {
      status: () => environmentStatus,
      ensured: () => environmentTarget,
      current: () => ({ workspace: "/workspace" }) as unknown as RegisteredEnvironment,
      retry: () => {},
      reconcile: () => {},
      subscribe: environmentChanges.subscribe,
    },
    environmentOf,
    realizer: {
      registration: () => registration,
    },
    specStore: specs,
  })
  let kind: TargetKind | undefined
  const hub: ConnectorHub = {
    ...platform.hub,
    registerTargetKind(candidate) {
      kind = candidate
      return platform.hub.registerTargetKind(candidate)
    },
  }
  const target = registerBotTarget({
    ctx,
    hub,
    table,
    subscribeBots: () => () => {},
    environments: { subscribe: trackedEnvironments.subscribe },
    realizer: { subscribe: trackedRealizer.subscribe },
    environmentServices: { subscribe: trackedEnvironmentServices.subscribe },
    environmentState: targetEnvironment.environmentState,
    environment: targetEnvironment.environment,
    vault: {
      forRun: () => {
        throw new Error("the test does not use the vault")
      },
      credentials: async () => [],
      item: async () => undefined,
      fingerprintGrant: async () => {},
    },
    identity: () => undefined,
    minimums: {
      get: (connectorId) => minimums.get(connectorId),
      subscribe: trackedMinimums.subscribe,
    },
    traffic,
    hostTrafficRefusal: () => refusal,
    routes: { subscribe: trackedRoutes.subscribe },
    specStore: {
      get: (botId) => specs.get(botId),
      subscribe: trackedSpecs.subscribe,
    },
    connectorName: (connectorId) => (connectorId === "desktop" ? "Desktop" : connectorId),
    peerTurn: () => undefined,
    broker: () => ({ submit: async () => ({ kind: "refused", reason: "not asked" }) }),
    warn: () => {},
  })
  const added = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "desktop" } },
    scope: { kind: "target", target: bot },
    base: { accounts: [], settings: {}, permissions: {} },
  })
  if (!added.ok) throw new Error(`the test could not add the desktop entry: ${added.refusal.kind}`)
  const kindOf = () => {
    if (kind === undefined) throw new Error("the bot target kind was not registered")
    return kind
  }
  return {
    refuse(reason: string) {
      refusal = reason
      routeChanges.emit({ kind: "route", botId: "b1" })
    },
    traffic,
    platform,
    hub,
    kindOf,
    target,
    specs,
    minimums,
    environmentServices,
    emitEnvironment: (botId: string) => environmentChanges.emit(botId),
    listenerCounts: () => ({
      specs: trackedSpecs.active(),
      minimums: trackedMinimums.active(),
      environmentServices: trackedEnvironmentServices.active(),
      environments: trackedEnvironments.active(),
      realizer: trackedRealizer.active(),
    }),
  }
}

function admissionBlock(hub: ConnectorHub) {
  const resolved = hub.entries.resolve(bot)
  const entry = resolved.entries.find((candidate) => candidate.entry.connector === "desktop")
  if (entry === undefined) throw new Error("the desktop entry was not resolved")
  return entry.blocks.find((block) => block.kind === "admission")
}

function generationOf(kind: TargetKind) {
  if (kind.generation === undefined) throw new Error("the bot target has no generation")
  return kind.generation(bot)
}

describe("the subscriptions of the bot target kind", () => {
  it("notifies the hub when a bot's VM spec changes and admits the connector afterwards", async () => {
    const fixture = await setup()
    try {
      await fixture.specs.adopt("b1", { origin: "default", spec: SMALL_SPEC })
      fixture.minimums.register("desktop", { memoryMiB: 4096 })
      expect(admissionBlock(fixture.hub)).toBeDefined()
      const seen: unknown[] = []
      const off = fixture.hub.entries.subscribe(() => {
        seen.push(admissionBlock(fixture.hub))
      })
      await fixture.specs.configure("b1", ENOUGH_SPEC, TEST_CAPACITY)
      off()
      expect(seen).toEqual([undefined])
      expect(admissionBlock(fixture.hub)).toBeUndefined()
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })

  it("notifies the hub when a connector minimum changes and refuses the connector afterwards", async () => {
    const fixture = await setup()
    try {
      await fixture.specs.adopt("b1", { origin: "default", spec: SMALL_SPEC })
      expect(admissionBlock(fixture.hub)).toBeUndefined()
      const seen: (string | undefined)[] = []
      const off = fixture.hub.entries.subscribe(() => {
        seen.push(admissionBlock(fixture.hub)?.kind)
      })
      const disposeMinimum = fixture.minimums.register("desktop", { memoryMiB: 4096 })
      disposeMinimum()
      off()
      expect(seen).toEqual(["admission", undefined])
      expect(admissionBlock(fixture.hub)).toBeUndefined()
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })

  it("keeps a connector that checks the exit itself, like that of real phones, on an exit", async () => {
    const fixture = await setup()
    try {
      fixture.refuse("the bot uses a VPN exit")
      const active = () =>
        fixture.hub.entries.resolve({ kind: "bot", id: "b1" }).entries.map((item) => item.active)
      expect(active()).toEqual([false])
      const off = fixture.traffic.register("desktop", "phone")
      expect(active()).toEqual([true])
      off()
      expect(active()).toEqual([false])
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })

  it("notifies the hub when the bot starts to use an exit, and the connector is not active", async () => {
    const fixture = await setup()
    try {
      const active = () =>
        fixture.hub.entries.resolve({ kind: "bot", id: "b1" }).entries.map((item) => item.active)
      expect(active()).toEqual([true])
      let changes = 0
      const off = fixture.hub.entries.subscribe(() => {
        changes += 1
      })
      fixture.refuse("the bot uses a VPN exit")
      off()
      expect(changes).toBe(1)
      expect(active()).toEqual([false])
      expect(admissionBlock(fixture.hub)).toMatchObject({
        reason: { en: expect.stringContaining("VPN exit") },
      })
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })

  it("notifies the hub when an environment service changes and generation sees it", async () => {
    const fixture = await setup()
    try {
      expect(generationOf(fixture.kindOf())).toEqual({
        unavailable: "the bot's preset is not registered yet",
      })
      const seen: unknown[] = []
      const off = fixture.hub.entries.subscribe(() => {
        seen.push(generationOf(fixture.kindOf()))
      })
      const detach = fixture.environmentServices.attach("b1", "token-1", ENVIRONMENT_SERVICE)
      fixture.emitEnvironment("b1")
      detach()
      off()
      expect(seen).toEqual([
        "token-1:0",
        "token-1:1",
        { unavailable: "the bot's preset is not registered yet" },
      ])
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })

  it("removes its listeners from every source when it is disposed", async () => {
    const fixture = await setup()
    try {
      expect(fixture.listenerCounts()).toEqual({
        specs: 1,
        minimums: 1,
        environmentServices: 1,
        environments: 1,
        realizer: 1,
      })
      fixture.target.dispose()
      expect(fixture.listenerCounts()).toEqual({
        specs: 0,
        minimums: 0,
        environmentServices: 0,
        environments: 0,
        realizer: 0,
      })
    } finally {
      fixture.target.dispose()
      await fixture.platform.dispose()
    }
  })
})
