import type { Admission, AdmissionRequest } from "@loutres/dsh-connectors/contract"
import {
  type BotEnvironmentMinimum,
  type BotEnvironmentNeed,
  type BotEnvironmentSpec,
  environmentShortfall,
  environmentShortfallText,
} from "../../shared/environment"
import type { ConnectorTraffic } from "../../shared/exits"
import type { HostTrafficRefusal } from "../exits/policy"

export interface ConnectorMinimums {
  register(connectorId: string, minimum: BotEnvironmentMinimum): () => void
  get(connectorId: string): BotEnvironmentMinimum | undefined
  list(): readonly { readonly connectorId: string; readonly minimum: BotEnvironmentMinimum }[]
  subscribe(listener: () => void): () => void
}

export function createConnectorMinimums(): ConnectorMinimums {
  const records = new Map<string, BotEnvironmentMinimum>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  return {
    register(connectorId, minimum) {
      if (connectorId === "") throw new Error("a connector minimum needs a connector id")
      if (records.has(connectorId)) {
        throw new Error(`connector "${connectorId}" already has a minimum VM spec`)
      }
      const held: BotEnvironmentMinimum = { ...minimum }
      records.set(connectorId, held)
      changed()
      return () => {
        if (records.get(connectorId) !== held) return
        records.delete(connectorId)
        changed()
      }
    },
    get: (connectorId) => records.get(connectorId),
    list: () =>
      [...records].map(([connectorId, minimum]) => ({ connectorId, minimum: { ...minimum } })),
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export interface ConnectorTrafficRecords {
  register(connectorId: string, traffic: ConnectorTraffic): () => void
  get(connectorId: string): ConnectorTraffic | undefined
  subscribe(listener: () => void): () => void
}

export function createConnectorTraffic(): ConnectorTrafficRecords {
  const records = new Map<string, { readonly traffic: ConnectorTraffic }>()
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of [...listeners]) listener()
  }
  return {
    register(connectorId, traffic) {
      if (connectorId === "") throw new Error("a connector's traffic needs a connector id")
      if (records.has(connectorId)) {
        throw new Error(`connector "${connectorId}" already said where its traffic leaves`)
      }
      const held = { traffic }
      records.set(connectorId, held)
      changed()
      return () => {
        if (records.get(connectorId) !== held) return
        records.delete(connectorId)
        changed()
      }
    },
    get: (connectorId) => records.get(connectorId)?.traffic,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export interface BotAdmissionDeps {
  readonly traffic: Pick<ConnectorTrafficRecords, "get">
  readonly hostTrafficRefusal: HostTrafficRefusal
  readonly minimums: Pick<ConnectorMinimums, "get">
  readonly spec: (botId: string) => BotEnvironmentSpec | undefined
  readonly connectorName: (connectorId: string) => string
}

export function createBotAdmission(deps: BotAdmissionDeps) {
  return (request: AdmissionRequest): Admission => {
    const name = deps.connectorName(request.connector)
    if (deps.traffic.get(request.connector) === undefined) {
      const refused = deps.hostTrafficRefusal(request.target.id)
      if (refused !== undefined) {
        return {
          admitted: false,
          reason: { en: `${name} reaches the network from the DSH Host: ${refused}` },
        }
      }
    }
    const minimum = deps.minimums.get(request.connector)
    if (minimum === undefined || Object.keys(minimum).length === 0) return { admitted: true }
    const spec = deps.spec(request.target.id)
    if (spec === undefined) {
      return {
        admitted: false,
        reason: {
          en: `${name} cannot be turned on yet: the bot's VM spec is read once its environment is ready`,
        },
      }
    }
    const shortfall = environmentShortfall(minimum, spec)
    if (shortfall === undefined) return { admitted: true }
    return { admitted: false, reason: { en: environmentShortfallText(name, shortfall) } }
  }
}

export function connectorMinimumNeeds(
  minimums: readonly { readonly connectorId: string; readonly minimum: BotEnvironmentMinimum }[],
  enabled: (connectorId: string) => boolean,
  nameOf: (connectorId: string) => string,
): readonly BotEnvironmentNeed[] {
  return minimums.flatMap(({ connectorId, minimum }) =>
    enabled(connectorId) && Object.keys(minimum).length > 0
      ? [{ connector: nameOf(connectorId), minimum: { ...minimum } }]
      : [],
  )
}
