import type { Context } from "@deepseek-ai/cordis"
import type {
  ApprovalBroker,
  ConnectorHub,
  Disposer,
  TargetKindHandle,
  TargetView,
} from "@loutres/dsh-connectors/contract"
import type { BotEnvironment } from "../../capabilities-contract"
import { sameEnvironmentSpec } from "../../shared/environment"
import type { BotRecord } from "../domain"
import type { EnvironmentKeeper } from "../environment"
import type { EnvironmentSpecStore } from "../environment-spec/store"
import type { HostTrafficRefusal } from "../exits/policy"
import type { ExitStore } from "../exits/store"
import type { PresetRealizer } from "../preset/realize"
import type { BotTable } from "../registry"
import { BotConnectorStreamsRemoteService } from "../remote"
import type { VaultAccess } from "../vaults/access"
import {
  type ConnectorMinimums,
  type ConnectorTrafficRecords,
  createBotAdmission,
} from "./admission"
import { createBotCapabilities } from "./capabilities"
import { type ConnectorSubprocess, createBotEnvironment } from "./environment"
import { createBotEscalation } from "./escalation"
import { createBotTargetKind, type EnvironmentState } from "./kind"
import { createBotConnectorPanels } from "./panels"
import { type BotOwnToolProvider, type BotTargetSurfaces, createBotTargetSurfaces } from "./surface"

export interface TargetEnvironmentWiringDeps {
  readonly ctx: Context
  readonly table: Pick<BotTable<BotRecord>, "get">
  readonly environments: Pick<
    EnvironmentKeeper,
    "status" | "ensured" | "current" | "retry" | "reconcile" | "subscribe"
  >
  readonly environmentOf: (botId: string) => { readonly subprocess?: unknown } | undefined
  readonly realizer: Pick<PresetRealizer, "registration">
  readonly specStore: Pick<EnvironmentSpecStore, "get" | "subscribe">
}

export interface TargetEnvironmentWiring {
  environmentState(botId: string): EnvironmentState
  environment(botId: string): BotEnvironment
}

export function createTargetEnvironmentWiring(
  deps: TargetEnvironmentWiringDeps,
): TargetEnvironmentWiring {
  const environmentGenerations = new Map<string, number>()
  const environmentState = (botId: string): EnvironmentState => {
    const status = deps.environments.status(botId)
    if (!status.ready) return { ready: false, reason: status.problem }
    const token = deps.realizer.registration(botId)?.revisionToken
    const ensured = deps.environments.ensured(botId)
    if (token === undefined || ensured === undefined || deps.environmentOf(botId) === undefined) {
      return { ready: false, reason: "the bot's preset is not registered yet" }
    }
    return {
      ready: true,
      generation: `${token}:${environmentGenerations.get(botId) ?? 0}`,
    }
  }
  const applySpec = (botId: string) => {
    const spec = deps.specStore.get(botId)
    if (spec === undefined) return
    const status = deps.environments.status(botId)
    if (!status.ready && status.pending !== true) {
      deps.environments.retry(botId)
      return
    }
    const ensured = deps.environments.ensured(botId)
    if (ensured !== undefined && !sameEnvironmentSpec(ensured.spec, spec)) {
      deps.environments.reconcile(botId)
    }
  }
  const environment = (botId: string) =>
    createBotEnvironment({
      access() {
        const subprocess = deps.environmentOf(botId)?.subprocess
        const workspace = deps.environments.current()?.workspace
        return subprocess === undefined || workspace === undefined
          ? undefined
          : { subprocess: subprocess as ConnectorSubprocess, workspace }
      },
      workspace: deps.environments.current()?.workspace ?? "",
      deadline: (ms) => AbortSignal.timeout(ms),
    })
  deps.ctx.effect(() => {
    const offs = [
      deps.environments.subscribe((botId) => {
        if (deps.environments.status(botId).ready) {
          environmentGenerations.set(botId, (environmentGenerations.get(botId) ?? 0) + 1)
          applySpec(botId)
        }
      }),
      deps.specStore.subscribe(applySpec),
    ]
    return () => {
      for (const off of offs) off()
    }
  }, "bot-core: connector environment")
  return { environmentState, environment }
}

export interface BotTargetRegistrationDeps {
  readonly ctx: Context
  readonly hub: ConnectorHub
  readonly table: Pick<BotTable<BotRecord>, "get" | "entries">
  readonly subscribeBots: (listener: () => void) => Disposer
  readonly environments: {
    subscribe(listener: (botId: string) => void): Disposer
  }
  readonly realizer: {
    subscribe(listener: (botId: string) => void): Disposer
  }
  readonly environmentServices: {
    subscribe(listener: (botId: string) => void): Disposer
  }
  readonly environmentState: (botId: string) => EnvironmentState
  readonly environment: (botId: string) => BotEnvironment
  readonly vault: VaultAccess
  readonly identity: (
    botId: string,
  ) => import("../../capabilities-contract").BotIdentity | undefined
  readonly minimums: Pick<ConnectorMinimums, "get" | "subscribe">
  readonly traffic: Pick<ConnectorTrafficRecords, "get" | "subscribe">
  readonly hostTrafficRefusal: HostTrafficRefusal
  readonly routes: Pick<ExitStore, "subscribe">
  readonly specStore: Pick<EnvironmentSpecStore, "get" | "subscribe">
  readonly connectorName: (connectorId: string) => string
  readonly peerTurn: (sessionId: string) => unknown
  readonly broker: (handle: () => TargetKindHandle) => ApprovalBroker
  readonly warn: (message: string) => void
  readonly own?: readonly BotOwnToolProvider[]
}

export interface BotTargetRegistration {
  readonly handle: TargetKindHandle
  readonly surfaces: BotTargetSurfaces
  dispose(): void
}

export function registerBotTarget(deps: BotTargetRegistrationDeps): BotTargetRegistration {
  const ids = () => [...deps.table.entries()].map(([id]) => id)
  const targets = () => {
    const list: TargetView[] = []
    for (const [id, record] of deps.table.entries()) {
      list.push({ kind: "bot", id, title: record.name })
    }
    return list
  }
  const subscribe = (listener: () => void) => {
    const offs = [
      deps.subscribeBots(listener),
      deps.environments.subscribe(() => listener()),
      deps.realizer.subscribe(() => listener()),
      deps.environmentServices.subscribe(() => listener()),
      deps.minimums.subscribe(() => listener()),
      deps.traffic.subscribe(() => listener()),
      deps.routes.subscribe((change) => {
        if (change.kind === "route") listener()
      }),
      deps.specStore.subscribe(() => listener()),
    ]
    return () => {
      for (const off of offs) off()
    }
  }
  let handle: TargetKindHandle | undefined
  const broker = deps.broker(() => {
    if (handle === undefined) throw new Error("bot-core: the bot target kind is not registered yet")
    return handle
  })
  const capabilities = createBotCapabilities({
    environment: deps.environment,
    vault: deps.vault,
    identity: deps.identity,
  })
  const admit = createBotAdmission({
    minimums: deps.minimums,
    traffic: deps.traffic,
    hostTrafficRefusal: deps.hostTrafficRefusal,
    spec: (botId) => deps.specStore.get(botId),
    connectorName: deps.connectorName,
  })
  const escalate = createBotEscalation({ peerTurn: deps.peerTurn })
  const kind = createBotTargetKind({
    targets: { list: targets, subscribe },
    capabilities,
    environmentState: deps.environmentState,
    admit,
    escalate,
    broker,
  })
  handle = deps.hub.registerTargetKind(kind)
  new BotConnectorStreamsRemoteService(
    deps.ctx,
    createBotConnectorPanels({
      hub: deps.hub,
      exists: (botId) => deps.table.get(botId) !== undefined,
    }),
  )
  const registered = handle
  const surfaces = createBotTargetSurfaces({
    handle: registered,
    bots: { list: ids, subscribe: deps.subscribeBots },
    changes: (listener) => deps.hub.entries.subscribe(listener),
    ...(deps.own === undefined ? {} : { own: deps.own }),
  })
  let known = new Set(ids())
  const offBots = deps.subscribeBots(() => {
    const current = new Set(ids())
    for (const id of known) {
      if (current.has(id)) continue
      void registered.removed({ kind: "bot", id }).catch((error: unknown) => {
        deps.warn(`bot-core: could not remove the connector data of bot "${id}": ${String(error)}`)
      })
    }
    known = current
  })
  return {
    handle: registered,
    surfaces,
    dispose() {
      offBots()
      surfaces.dispose()
      registered.dispose()
    },
  }
}
