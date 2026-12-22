import { createHash } from "node:crypto"
import type {
  BotConnectionProvider,
  BotConnector,
  BotConnectorConnection,
  BotConnectorEnvironment,
} from "../src/contract"
import { createConnectionAccess, type OpenConnection } from "../src/host/connections/access"
import { createOAuthClients } from "../src/host/connections/clients"
import { createSignInCompletion } from "../src/host/connections/complete-signin"
import {
  createCredentialRecords,
  createSecretValueRecords,
} from "../src/host/connections/credential-records"
import { createCredentialSignIn } from "../src/host/connections/credential-signin"
import type { ConnectionRecord } from "../src/host/connections/domain"
import { createConnectionForget } from "../src/host/connections/forget"
import { createManagedSignIns } from "../src/host/connections/managed-signin"
import { createManagedStatus } from "../src/host/connections/managed-status"
import type { OAuthFetch } from "../src/host/connections/oauth"
import { createOAuthSignIn } from "../src/host/connections/oauth-signin"
import { createConnectionPanel } from "../src/host/connections/panel"
import { createConnectionProviders } from "../src/host/connections/providers"
import { createConnectionRemovals } from "../src/host/connections/removals"
import { createSecretSignIn } from "../src/host/connections/secret-signin"
import { createConnectionServices } from "../src/host/connections/services"
import { type ConnectionStore, connectionInfo } from "../src/host/connections/store"
import { type ConnectionTokens, createConnectionTokens } from "../src/host/connections/tokens"
import {
  type ConnectionCredentialRecords,
  createConnectionVault,
} from "../src/host/connections/vault"
import { createConnectorApprovals } from "../src/host/connectors/approvals"
import { createEventPoller } from "../src/host/events/poller"
import { botSubject, type ConnectorSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"

export function memoryCredentials(): ConnectionCredentialRecords & {
  records: Map<string, unknown>
} {
  const records = new Map<string, unknown>()
  return {
    records,
    async readRecord(key) {
      return records.get(key) as { kind: string; payload?: unknown } | undefined
    },
    async modifyRecord(key, mutate) {
      const next = await mutate()
      if (next !== undefined) records.set(key, next)
      return next
    },
    async deleteRecord(key) {
      records.delete(key)
    },
  }
}

export const OWNER = { kind: "owner" }

export function oauthConnection(
  tokens: Pick<ConnectionTokens, "accessToken">,
  record: ConnectionRecord,
  store: Pick<ConnectionStore, "setStatus">,
): BotConnectorConnection {
  return {
    info: connectionInfo(record),
    access: {
      token: (request) => tokens.accessToken(record.id, request),
      reject: (reason) => store.setStatus(record.id, "needs-reauth", reason),
    },
  }
}

export function connectionsSetup(options: {
  readonly providers: readonly BotConnectionProvider[]
  readonly connectors: readonly BotConnector<unknown, unknown>[]
  readonly fetch: OAuthFetch
  readonly environment?: BotConnectorEnvironment
  readonly now?: () => number
}) {
  const providers = createConnectionProviders()
  const setup = brokerSetup({
    ...(options.environment === undefined ? {} : { connectorEnvironment: options.environment }),
    providers,
    connection: (record, signal) => opened(record, signal),
  })
  const now = options.now ?? setup.clock.now
  const credentials = memoryCredentials()
  const vault = createConnectionVault(credentials)
  const credentialRecords = createCredentialRecords({
    readRecord: (key) => credentials.readRecord(key),
    modifyRecord: (key, mutate) => credentials.modifyRecord(key, mutate),
    deleteRecord: (key) => credentials.deleteRecord(key),
  })
  const secretRecords = createSecretValueRecords({
    readRecord: (key) => credentials.readRecord(key),
    modifyRecord: (key, mutate) => credentials.modifyRecord(key, mutate),
    deleteRecord: (key) => credentials.deleteRecord(key),
  })
  const stops = options.providers.map((provider) => providers.register(provider))
  for (const connector of options.connectors) setup.catalog.register(connector)
  const services = createConnectionServices(setup.catalog, providers)
  const clients = createOAuthClients({
    store: setup.connectionStore,
    vault,
    providers,
    warn: () => {},
  })
  const connectionTokens = createConnectionTokens({
    store: setup.connectionStore,
    vault,
    providers,
    client: (provider) => clients.credentials(provider),
    fetch: options.fetch,
    now,
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const opened: OpenConnection = createConnectionAccess({
    providers,
    store: setup.connectionStore,
    tokens: connectionTokens,
    credentials: credentialRecords,
    secrets: secretRecords,
    fetch: (url, init) => fetch(url, init),
    deadline: (ms) => AbortSignal.timeout(ms),
    warn: (message) => setup.log.push(`warn ${message}`),
  })
  let ids = 0
  const subjectExists = (subject: ConnectorSubject) =>
    subject.kind === "bot"
      ? setup.bots.has(subject.botId)
      : setup.workspaces.has(subject.workspaceId)
  const requests = {
    providers,
    services,
    store: setup.connectionStore,
    exists: subjectExists,
  }
  const complete = createSignInCompletion({
    store: setup.connectionStore,
    senders: { start: (connectionId) => setup.senderStore.start(connectionId, "connected") },
    exists: subjectExists,
    newConnectionId: () => `conn-${++ids}`,
    now,
  })
  const signIn = createOAuthSignIn({
    ...requests,
    complete,
    vault,
    tokens: connectionTokens,
    clients,
    client: (provider) => clients.credentials(provider),
    fetch: options.fetch,
    secret: () => `secret-${++ids}-${Math.random().toString(36).slice(2)}`,
    challenge: (verifier) => createHash("sha256").update(verifier).digest("base64url"),
    newAttemptId: () => `att-${++ids}`,
    now,
    later: setup.clock.later,
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const managed = createManagedSignIns({
    ...requests,
    complete,
    newAttemptId: () => `att-${++ids}`,
    now,
    later: setup.clock.later,
    deadline: () => new AbortController().signal,
    warn: (message) => setup.log.push(`warn ${message}`),
  })
  const credential = createCredentialSignIn({
    ...requests,
    complete,
    records: credentialRecords,
    fetch: (url, init) => fetch(url, init),
    deadline: (ms) => AbortSignal.timeout(ms),
    warn: (message) => setup.log.push(`warn ${message}`),
  })
  const secret = createSecretSignIn({
    ...requests,
    complete,
    records: secretRecords,
  })
  const managedStatus = createManagedStatus({
    providers,
    store: setup.connectionStore,
    warn: (message) => setup.log.push(`warn ${message}`),
  })
  const stopStatus = managedStatus.start()
  managedStatus.subscribeReadiness(() => setup.readiness.sync())
  const removals = createConnectionRemovals({
    providers,
    store: setup.connectionStore,
    readiness: managedStatus,
    deadline: () => new AbortController().signal,
    now,
    warn: (message) => setup.log.push(`warn ${message}`),
  })
  const stopRemovals = removals.start()
  const panel = createConnectionPanel({
    providers,
    services,
    store: setup.connectionStore,
    clients,
    oauth: signIn,
    managed,
    providerReadiness: managedStatus,
    removals,
    credential,
    secret,
    credentialRecords,
    secretRecords,
    vault,
    tokens: connectionTokens,
    fetch: options.fetch,
    deadline: (ms) => AbortSignal.timeout(ms),
    exists: (botId) => setup.bots.has(botId),
    senders: { forget: (connectionId) => setup.senderStore.forget(connectionId) },
  })
  const forget = createConnectionForget({
    store: setup.connectionStore,
    credentialRecords,
    secretRecords,
    tokens: connectionTokens,
    vault,
    senders: { forget: (connectionId) => setup.senderStore.forget(connectionId) },
  })
  const poller = () =>
    createEventPoller({
      catalog: setup.catalog,
      shield: async (_botId, events) => events,
      screen: async (connectionId, connectorId, events) =>
        (await setup.senderPolicies.screen(connectionId, connectorId, events)).deliver,
      connections: setup.connectionStore,
      subscribers: (connectionId, connector) =>
        [...setup.bots].filter(
          (botId) =>
            setup.connectionStore.isAssigned(botSubject(botId), connectionId) &&
            setup.settings.delivery(botId, connector.id) !== "off",
        ),
      store: setup.eventStore,
      connection: (record, signal) => opened(record, signal),
      later: setup.clock.later,
      deadline: (ms) => AbortSignal.timeout(ms),
      now,
      warn: (message) => setup.log.push(`warn ${message}`),
    })
  return {
    ...setup,
    stops,
    credentials,
    credentialRecords,
    secretRecords,
    vault,
    providers,
    clients,
    connectionTokens,
    signIn,
    managed,
    managedStatus,
    stopStatus,
    removals,
    stopRemovals,
    open: opened,
    forget: (providerId: string) => forget.provider(providerId),
    panel,
    poller,
  }
}

export function actionViews(setup: ReturnType<typeof brokerSetup>, botId: string) {
  const approvals = createConnectorApprovals({
    ...setup,
    exists: (id) => id === botId,
    now: () => 0,
  })
  return setup.ledger.list(botId).map((action) => approvals.view(action))
}
