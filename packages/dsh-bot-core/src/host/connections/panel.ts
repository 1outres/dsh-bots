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
  type CredentialConnectResult,
  type CredentialField,
  type CredentialServerRule,
  connectionLabelProblem,
} from "../../shared/connections"
import { botSubject, type ConnectorText } from "../../shared/connectors"
import type { RemoteCaller } from "../connectors/approvals"
import type { OAuthClients } from "./clients"
import type { CredentialSecretRecords, SecretValueRecords } from "./credential-records"
import type { CredentialSignIn } from "./credential-signin"
import type { ConnectionRecord } from "./domain"
import type { ManagedSignIns } from "./managed-signin"
import type { ManagedStatus } from "./managed-status"
import { type OAuthFetch, revokeToken } from "./oauth"
import type { OAuthSignIn } from "./oauth-signin"
import type { ConnectionProviders } from "./providers"
import type { ConnectionRemovals } from "./removals"
import type { SecretSignIn } from "./secret-signin"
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
  credential: CredentialSignIn
  secret: SecretSignIn
  credentialRecords: Pick<CredentialSecretRecords, "remove">
  secretRecords: Pick<SecretValueRecords, "remove">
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
  connectCredential(
    caller: RemoteCaller | undefined,
    request: unknown,
  ): Promise<CredentialConnectResult>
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

const textCopy = (text: ConnectorText): ConnectorText =>
  text.ja === undefined ? { en: text.en } : { en: text.en, ja: text.ja }

function credentialServerRuleOf(rule: CredentialServerRule): CredentialServerRule {
  switch (rule.kind) {
    case "asked":
      return {
        kind: "asked",
        label: textCopy(rule.label),
        ...(rule.help === undefined ? {} : { help: textCopy(rule.help) }),
        example: rule.example,
      }
    case "fixed":
      return { kind: "fixed", url: rule.url }
  }
}

function credentialFieldOf(field: CredentialField): CredentialField {
  const shared = {
    key: field.key,
    label: textCopy(field.label),
    ...(field.help === undefined ? {} : { help: textCopy(field.help) }),
    ...(field.pattern === undefined ? {} : { pattern: field.pattern }),
    maxLength: field.maxLength,
  }
  switch (field.kind) {
    case "secret":
      return { ...shared, kind: "secret" }
    case "text":
      return { ...shared, kind: "text", required: field.required }
  }
}

function owner(caller: RemoteCaller | undefined) {
  if (caller?.kind !== "owner") throw new Error("only the owner of this DSH manages connections")
}

type Removal = { readonly revoked: true } | { readonly revoked: false; readonly reason: string }

export function createConnectionPanel(deps: ConnectionPanelDeps): ConnectionPanel {
  const viewOf = (record: ConnectionRecord): ConnectionView => {
    const info = connectionInfo(record)
    const bots = deps.store.botsOf(record.id).filter((botId) => deps.exists(botId))
    const { authority } = record
    switch (authority.kind) {
      case "oauth":
        return { ...info, method: "oauth", grantedScopes: authority.grantedScopes, bots }
      case "managed":
        return { ...info, method: "managed", bots }
      case "credential":
        return {
          ...info,
          method: "credential",
          server: authority.server,
          parameters: { ...authority.parameters },
          bots,
        }
      case "secret":
        return { ...info, method: "secret", bots }
    }
  }
  const methodOf = (provider: BotConnectionProvider): ConnectionMethodView => {
    switch (provider.kind) {
      case "oauth":
        return {
          kind: "oauth",
          client: deps.clients.view(provider.id),
          callbackPath: CONNECTION_CALLBACK_PATH,
        }
      case "managed":
        return { kind: "managed", readiness: provider.readiness.read() }
      case "credential":
        return {
          kind: "credential",
          server: credentialServerRuleOf(provider.server),
          fields: provider.fields.map(credentialFieldOf),
        }
      case "secret":
        return { kind: "secret", fields: provider.fields.map(credentialFieldOf) }
    }
  }
  const providerName = (record: ConnectionRecord) =>
    deps.providers.get(record.provider)?.name ?? `the provider "${record.provider}"`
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
      ...(provider.identity === undefined ? {} : { identity: provider.identity }),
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
    async connectCredential(caller, request) {
      owner(caller)
      const wanted =
        typeof request === "object" && request !== null
          ? (request as { readonly provider?: unknown }).provider
          : undefined
      const provider = typeof wanted === "string" ? deps.providers.get(wanted) : undefined
      const outcome =
        provider?.kind === "secret"
          ? await deps.secret.connect(request)
          : await deps.credential.connect(request)
      switch (outcome.connected) {
        case true:
          return { connected: true, view: viewOf(outcome.record) }
        case false:
          return outcome
      }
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
      await deps.store.assign(botSubject(botId), record.id, assigned)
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
      switch (authority.kind) {
        case "managed":
          deps.managed.cancelFor(record.id)
          return { connectionId: record.id, ...(await deps.removals.remove(record, detach)) }
        case "oauth": {
          const removal = await revoke(record)
          deps.tokens.forget(record.id)
          await deps.vault.removeGrant(record.id)
          await detach()
          return { connectionId: record.id, ...removal }
        }
        case "credential": {
          await deps.credentialRecords.remove(record.id)
          await detach()
          const name = providerName(record)
          return {
            connectionId: record.id,
            revoked: false,
            reason: `the key is still at ${name}; remove it in the settings of ${name}`,
          }
        }
        case "secret": {
          await deps.secretRecords.remove(record.id)
          await detach()
          return { connectionId: record.id, revoked: true }
        }
      }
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
