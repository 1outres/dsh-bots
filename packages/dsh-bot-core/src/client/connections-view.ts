import {
  type BotConnectionsSnapshot,
  type ConnectionAttemptView,
  type ConnectionMethod,
  type ConnectionMethodView,
  type ConnectionProviderFailureCode,
  type ConnectionProviderReadiness,
  type ConnectionProviderView,
  type ConnectionStatus,
  type ConnectionView,
  connectionName,
  type OAuthClientView,
} from "../shared/connections"
import type { ConnectorShown } from "./connector-shown"

export const clientRegisters = (client: OAuthClientView): boolean => client.kind === "registered"

export const oauthClientReady = (client: OAuthClientView): boolean =>
  client.configured || clientRegisters(client)

export function providerIdsOf(connectors: readonly ConnectorShown[]): readonly string[] {
  return [
    ...new Set(
      connectors.flatMap((view) =>
        view.connector.connections === undefined ? [] : [view.connector.connections.provider],
      ),
    ),
  ]
}

export function providersOf(
  snapshot: BotConnectionsSnapshot,
  connectors: readonly ConnectorShown[],
): readonly ConnectionProviderView[] {
  return providerIdsOf(connectors).flatMap((id) =>
    snapshot.providers.filter((provider) => provider.id === id),
  )
}

export type ProviderStanding =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "preparing" }
  | { readonly kind: "failed"; readonly code: ConnectionProviderFailureCode }
  | {
      readonly kind: "attention"
      readonly count: number
      readonly status: Exclude<ConnectionStatus, "active">
      readonly method: ConnectionMethod
    }
  | { readonly kind: "none" }
  | { readonly kind: "connected"; readonly count: number }

function setupStanding(method: ConnectionMethodView): ProviderStanding | undefined {
  switch (method.kind) {
    case "oauth":
      return oauthClientReady(method.client) ? undefined : { kind: "unconfigured" }
    case "managed":
      return readinessStanding(method.readiness)
    case "credential":
    case "secret":
      return undefined
  }
}

function readinessStanding(readiness: ConnectionProviderReadiness): ProviderStanding | undefined {
  switch (readiness.state) {
    case "preparing":
      return { kind: "preparing" }
    case "failed":
      return { kind: "failed", code: readiness.code }
    case "ready":
      return undefined
  }
}

const needsAttention = (
  connection: ConnectionView,
): connection is ConnectionView & { readonly status: Exclude<ConnectionStatus, "active"> } =>
  connection.status !== "active"

export type AssignedTo = (connection: ConnectionView) => boolean

export const assignedToBot =
  (botId: string): AssignedTo =>
  (connection) =>
    connection.bots.includes(botId)

export const assignedAmong =
  (connectionIds: ReadonlySet<string>): AssignedTo =>
  (connection) =>
    connectionIds.has(connection.id)

export function providerStanding(
  snapshot: BotConnectionsSnapshot,
  provider: ConnectionProviderView,
  assignedTo: AssignedTo,
): ProviderStanding {
  const setup = setupStanding(provider.method)
  if (setup !== undefined) return setup
  const { assigned } = accountsFor(snapshot, provider.id, assignedTo)
  if (assigned.length === 0) return { kind: "none" }
  const unusable = assigned.find(needsAttention)
  if (unusable === undefined) return { kind: "connected", count: assigned.length }
  return {
    kind: "attention",
    count: assigned.length,
    status: unusable.status,
    method: unusable.method,
  }
}

export function accountsFor(
  snapshot: BotConnectionsSnapshot,
  provider: string,
  assignedTo: AssignedTo,
) {
  const mine = snapshot.connections.filter((connection) => connection.provider === provider)
  return {
    assigned: mine.filter(assignedTo),
    others: mine.filter((connection) => !assignedTo(connection)),
  }
}

export const redirectUriOf = (origin: string, callbackPath: string) => `${origin}${callbackPath}`

export function providerReady(provider: ConnectionProviderView): boolean {
  const { method } = provider
  switch (method.kind) {
    case "oauth":
      return oauthClientReady(method.client)
    case "managed":
      return method.readiness.state === "ready"
    case "credential":
    case "secret":
      return true
  }
}

export function setupNeeded(method: ConnectionMethodView): boolean {
  switch (method.kind) {
    case "oauth":
    case "managed":
      return true
    case "credential":
    case "secret":
      return false
  }
}

export function accountsSetupNeeded(providers: readonly ConnectionProviderView[]): boolean {
  return providers.some((provider) => setupNeeded(provider.method))
}

export const attemptOf = (
  snapshot: BotConnectionsSnapshot,
  attemptId: string | undefined,
): ConnectionAttemptView | undefined =>
  attemptId === undefined
    ? undefined
    : snapshot.attempts.find((attempt) => attempt.id === attemptId)

export const accountLabel = (connection: Pick<ConnectionView, "label" | "account">) =>
  connectionName(connection)

export const servicesLabel = (provider: ConnectionProviderView, services: readonly string[]) =>
  provider.services
    .filter((service) => services.includes(service.connectorId))
    .map((service) => service.name)
    .join(", ")

export async function openSignIn(
  start: () => Promise<{ readonly url: string; readonly attemptId: string }>,
): Promise<{ readonly attemptId: string; readonly url: string; readonly opened: boolean }> {
  const tab = window.open("", "_blank")
  try {
    const authorization = await start()
    if (tab === null) return { ...authorization, opened: false }
    tab.opener = null
    tab.location.href = authorization.url
    return { ...authorization, opened: true }
  } catch (error) {
    tab?.close()
    throw error
  }
}
