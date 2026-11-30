import type { BotConnectionProvider } from "../../connector-contract"
import {
  type BotConnectionsSnapshot,
  CONNECTION_CALLBACK_PATH,
  type ConnectionAttemptDetail,
  type ConnectionAttemptView,
  type ConnectionAuthorization,
  type ConnectionMethodView,
  type ConnectionProviderView,
  type ConnectionRemoval,
  type ConnectionView,
  connectionLabelProblem,
} from "../../shared/connections"
import type { RemoteCaller } from "../connectors/approvals"
import type { OAuthClients } from "./clients"
import type { ConnectionRecord } from "./domain"
import type { ManagedSignIns } from "./managed-signin"
import type { ManagedStatus } from "./managed-status"
import { type OAuthFetch, revokeToken } from "./oauth"
import type { OAuthSignIn } from "./oauth-signin"
import type { ConnectionProviders } from "./providers"
import type { ConnectionRemovals } from "./removals"
import type { ConnectionServices } from "./services"
import { type ConnectionStore, connectionInfo } from "./store"
import { messageOf } from "./texts"
import type { ConnectionTokens } from "./tokens"
import type { ConnectionVault } from "./vault"

export interface ConnectionPanelDeps {
  providers: Pick<ConnectionProviders, "get" | "list" | "subscribe">
  services: ConnectionServices
  store: ConnectionStore
  clients: Pick<OAuthClients, "view" | "configure" | "subscribe">
  oauth: Pick<OAuthSignIn, "start" | "attempts" | "subscribe">
  managed: Pick<
    ManagedSignIns,
    "begin" | "submit" | "cancel" | "cancelFor" | "detail" | "attempts" | "subscribe"
  >
  providerReadiness: Pick<ManagedStatus, "subscribeReadiness">
  removals: Pick<ConnectionRemovals, "remove" | "views">
  vault: Pick<ConnectionVault, "grant" | "removeGrant">
  tokens: Pick<ConnectionTokens, "forget">
  fetch: OAuthFetch
  deadline(ms: number): AbortSignal
  exists(botId: string): boolean
  senders: { forget(connectionId: string): Promise<void> }
}

export interface ConnectionPanel {
  snapshot(): BotConnectionsSnapshot
  configureClient(
    caller: RemoteCaller | undefined,
    provider: string,
    change: unknown,
  ): Promise<ConnectionProviderView>
  authorize(caller: RemoteCaller | undefined, request: unknown): Promise<ConnectionAuthorization>
  begin(caller: RemoteCaller | undefined, request: unknown): Promise<ConnectionAttemptView>
  submit(
    caller: RemoteCaller | undefined,
    attemptId: unknown,
    stepId: unknown,
    answer: unknown,
  ): Promise<ConnectionAttemptView>
  cancel(caller: RemoteCaller | undefined, attemptId: unknown): Promise<ConnectionAttemptView>
  attempt(caller: RemoteCaller | undefined, attemptId: unknown): ConnectionAttemptDetail
  rename(
    caller: RemoteCaller | undefined,
    connectionId: string,
    label: unknown,
  ): Promise<ConnectionView>
  assign(
    caller: RemoteCaller | undefined,
    botId: string,
    connectionId: string,
    assigned: unknown,
  ): Promise<ConnectionView>
  disconnect(caller: RemoteCaller | undefined, connectionId: string): Promise<ConnectionRemoval>
  subscribe(listener: () => void): () => void
}

const REVOKE_TIMEOUT_MS = 15_000

function owner(caller: RemoteCaller | undefined) {
  if (caller?.kind !== "owner") throw new Error("only the owner of this DSH manages connections")
}

type Removal = { readonly revoked: true } | { readonly revoked: false; readonly reason: string }

export function createConnectionPanel(deps: ConnectionPanelDeps): ConnectionPanel {
  const viewOf = (record: ConnectionRecord): ConnectionView => {
    const info = connectionInfo(record)
    const bots = deps.store.botsOf(record.id).filter((botId) => deps.exists(botId))
    return record.authority.kind === "oauth"
      ? { ...info, method: "oauth", grantedScopes: record.authority.grantedScopes, bots }
      : { ...info, method: "managed", bots }
  }
  const methodOf = (provider: BotConnectionProvider): ConnectionMethodView =>
    provider.kind === "oauth"
      ? {
          kind: "oauth",
          client: deps.clients.view(provider.id),
          callbackPath: CONNECTION_CALLBACK_PATH,
        }
      : { kind: "managed", readiness: provider.readiness.read() }
  const requireProvider = (id: string) => {
    const provider = deps.providers.get(id)
    if (provider === undefined) throw new Error(`the provider "${id}" is not registered`)
    return provider
  }
  const providerView = (id: string): ConnectionProviderView => {
    const provider = requireProvider(id)
    return {
      id,
      name: provider.name,
      services: deps.services.of(id),
      method: methodOf(provider),
      development: provider.development === true,
      ...(provider.guide === undefined ? {} : { guide: provider.guide }),
    }
  }
  const require = (connectionId: unknown) => {
    const record = typeof connectionId === "string" ? deps.store.get(connectionId) : undefined
    if (record === undefined) throw new Error("no such connection")
    return record
  }
  const revoke = async (record: ConnectionRecord): Promise<Removal> => {
    const provider = deps.providers.get(record.provider)
    const endpoint = provider?.kind === "oauth" ? provider.oauth.revocationEndpoint : undefined
    if (endpoint === undefined) {
      return {
        revoked: false,
        reason: "the provider offers no revocation; remove the access in the account's settings",
      }
    }
    try {
      const grant = await deps.vault.grant(record.id)
      await revokeToken(deps.fetch, endpoint, grant.refreshToken, deps.deadline(REVOKE_TIMEOUT_MS))
      return { revoked: true }
    } catch (error) {
      return {
        revoked: false,
        reason: `the provider did not confirm the revocation (${messageOf(error)}); remove the access in the account's settings`,
      }
    }
  }
  return {
    snapshot: () => ({
      providers: deps.providers.list().map((provider) => providerView(provider.id)),
      connections: deps.store.list().map(viewOf),
      attempts: [...deps.oauth.attempts(), ...deps.managed.attempts()].sort(
        (a, b) => b.startedAt - a.startedAt,
      ),
      removals: deps.removals.views(),
    }),
    async configureClient(caller, provider, change) {
      owner(caller)
      const found = requireProvider(provider)
      if (found.kind !== "oauth") throw new Error(`${found.name} does not sign in with OAuth`)
      await deps.clients.configure(provider, change)
      return providerView(provider)
    },
    async authorize(caller, request) {
      owner(caller)
      return deps.oauth.start(request)
    },
    async begin(caller, request) {
      owner(caller)
      return deps.managed.begin(request)
    },
    async submit(caller, attemptId, stepId, answer) {
      owner(caller)
      return deps.managed.submit(attemptId, stepId, answer)
    },
    async cancel(caller, attemptId) {
      owner(caller)
      return deps.managed.cancel(attemptId)
    },
    attempt(caller, attemptId) {
      owner(caller)
      return deps.managed.detail(attemptId)
    },
    async rename(caller, connectionId, label) {
      owner(caller)
      require(connectionId)
      if (typeof label !== "string") throw new Error("the label must be text")
      const problem = connectionLabelProblem(label)
      if (problem !== undefined) throw new Error(problem)
      return viewOf(await deps.store.rename(connectionId, label.trim()))
    },
    async assign(caller, botId, connectionId, assigned) {
      owner(caller)
      const record = require(connectionId)
      if (!deps.exists(botId)) throw new Error(`bot "${botId}" does not exist`)
      if (typeof assigned !== "boolean") throw new Error("assigned must be true or false")
      await deps.store.assign(botId, record.id, assigned)
      return viewOf(require(connectionId))
    },
    async disconnect(caller, connectionId) {
      owner(caller)
      const record = require(connectionId)
      const { authority } = record
      const detach = async () => {
        await deps.store.remove(record.id)
        await deps.senders.forget(record.id)
      }
      if (authority.kind === "managed") {
        deps.managed.cancelFor(record.id)
        return { connectionId: record.id, ...(await deps.removals.remove(record, detach)) }
      }
      const removal = await revoke(record)
      deps.tokens.forget(record.id)
      await deps.vault.removeGrant(record.id)
      await detach()
      return { connectionId: record.id, ...removal }
    },
    subscribe(listener) {
      const offs = [
        deps.providers.subscribe(listener),
        deps.store.subscribe(listener),
        deps.clients.subscribe(listener),
        deps.oauth.subscribe(listener),
        deps.managed.subscribe(listener),
        deps.providerReadiness.subscribeReadiness(() => listener()),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  }
}
