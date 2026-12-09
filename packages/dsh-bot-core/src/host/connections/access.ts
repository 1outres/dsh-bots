import type {
  BotConnectionProvider,
  BotConnectorConnection,
  BotCredentialConnectionProvider,
  BotManagedConnectionProvider,
  BotSecretConnectionProvider,
} from "../../connector-contract"
import type { ConnectionMethod } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { type CredentialFetch, createCredentialHttp } from "./credential-http"
import {
  type CredentialSecretRecords,
  type SecretValueRecords,
  wipeSecrets,
} from "./credential-records"
import type { ConnectionAuthority, ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import { type ConnectionStore, connectionInfo } from "./store"
import { keyRefusedText, messageOf, notReadyReason, statusProblem } from "./texts"
import type { ConnectionTokens } from "./tokens"

export interface ConnectionAccessDeps {
  providers: Pick<ConnectionProviders, "get">
  store: Pick<ConnectionStore, "get" | "setStatus">
  tokens: Pick<ConnectionTokens, "accessToken" | "refuse">
  credentials: Pick<CredentialSecretRecords, "read">
  secrets: Pick<SecretValueRecords, "read">
  fetch: CredentialFetch
  deadline(ms: number): AbortSignal
  warn(message: string): void
}

export interface OpenedConnection {
  readonly connection: BotConnectorConnection<unknown>
  release(): Promise<void>
}

export type OpenConnection = (
  record: ConnectionRecord,
  signal: AbortSignal,
) => Promise<OpenedConnection>

const KIND_WORDS: Readonly<Record<ConnectionMethod, string>> = {
  oauth: "signs in with OAuth",
  managed: "keeps its accounts itself",
  credential: "connects with a key",
  secret: "keeps secret values",
}

export function createConnectionAccess(deps: ConnectionAccessDeps): OpenConnection {
  const providerOf = <K extends BotConnectionProvider["kind"]>(
    record: ConnectionRecord,
    kind: K,
  ): Extract<BotConnectionProvider, { kind: K }> => {
    const provider = deps.providers.get(record.provider)
    if (provider === undefined) {
      throw new Error(`the provider "${record.provider}" is not registered now`)
    }
    if (provider.kind !== kind) {
      throw new Error(
        `${provider.name} ${KIND_WORDS[provider.kind]}, but this account was connected as one that ${KIND_WORDS[kind]}; connect it again`,
      )
    }
    return provider as Extract<BotConnectionProvider, { kind: K }>
  }
  const activeRecord = (record: ConnectionRecord): ConnectionRecord => {
    const current = deps.store.get(record.id)
    if (current === undefined) throw new Error("the account is no longer connected")
    if (current.status !== "active") {
      throw new Error(
        statusProblem("this account", current.authority.kind, current.status, current.statusReason),
      )
    }
    return current
  }

  const oauth = (record: ConnectionRecord): OpenedConnection => ({
    connection: {
      info: connectionInfo(record),
      access: {
        token: (options?: { readonly refresh?: boolean }) =>
          deps.tokens.accessToken(record.id, options),
        reject: (reason: ConnectorText) => deps.tokens.refuse(record.id, reason),
      },
    },
    release: async () => {},
  })

  const managed = async (
    record: ConnectionRecord,
    authority: Extract<ConnectionAuthority, { kind: "managed" }>,
    signal: AbortSignal,
  ): Promise<OpenedConnection> => {
    const provider: BotManagedConnectionProvider<unknown> = providerOf(record, "managed")
    activeRecord(record)
    const readiness = provider.readiness.read()
    if (readiness.state !== "ready") throw new Error(notReadyReason(provider.name, readiness))
    const opening = await provider.open(
      { connectionId: record.id, subject: record.account.subject, reference: authority.reference },
      signal,
    )
    if (typeof opening !== "object" || opening === null) {
      throw new Error(`${provider.name} gave no answer when it opened this account`)
    }
    if (opening.ok === true) {
      const release = opening.release
      if (typeof release !== "function") {
        throw new Error(`${provider.name} opened this account without a way to release it`)
      }
      return {
        connection: { info: connectionInfo(record), access: opening.access },
        release: () =>
          Promise.resolve()
            .then(() => release())
            .catch((error: unknown) => {
              deps.warn(
                `bot-core: ${provider.name} could not release connection "${record.id}": ${messageOf(error)}`,
              )
            }),
      }
    }
    if (typeof opening.reason !== "string") {
      throw new Error(`${provider.name} refused to open this account without a reason`)
    }
    throw new Error(`${provider.name} cannot use this account now: ${opening.reason}`)
  }

  const senderOf = async (
    provider: BotCredentialConnectionProvider<unknown>,
    record: ConnectionRecord,
    authority: Extract<ConnectionAuthority, { kind: "credential" }>,
    authorizedAt: number,
  ) => {
    const secrets = await deps.credentials.read(record.id)
    try {
      const key = secrets[provider.http.secret]
      if (key === undefined) {
        throw new Error(`the stored key of this account has no "${provider.http.secret}"`)
      }
      return createCredentialHttp({
        server: authority.server,
        scheme: provider.http,
        secret: key.copy(),
        fetch: deps.fetch,
        deadline: deps.deadline,
        rejection: {
          kind: "open",
          refuse: (status) =>
            deps.store.setStatus(record.id, "needs-reauth", keyRefusedText(provider.name, status), {
              authorizedAt,
            }),
        },
        warn: deps.warn,
      })
    } finally {
      wipeSecrets(secrets)
    }
  }

  const secret = async (record: ConnectionRecord): Promise<OpenedConnection> => {
    const provider: BotSecretConnectionProvider<unknown> = providerOf(record, "secret")
    const current = activeRecord(record)
    const info = connectionInfo(current)
    const values = await deps.secrets.read(record.id)
    if (Object.keys(values).length === 0) {
      throw new Error("the stored values of this account are missing")
    }
    let access: unknown
    try {
      access = provider.open({ info, values })
    } catch (error) {
      wipeSecrets(values)
      deps.warn(
        `bot-core: ${provider.name} could not open connection "${record.id}": ${messageOf(error)}`,
      )
      throw new Error(`${provider.name} could not open this account`)
    }
    return {
      connection: { info, access },
      release: async () => {
        wipeSecrets(values)
      },
    }
  }

  const credential = async (
    record: ConnectionRecord,
    authority: Extract<ConnectionAuthority, { kind: "credential" }>,
  ): Promise<OpenedConnection> => {
    const provider: BotCredentialConnectionProvider<unknown> = providerOf(record, "credential")
    const current = activeRecord(record)
    const sender = await senderOf(provider, record, authority, current.authorizedAt)
    const info = connectionInfo(current)
    let access: unknown
    try {
      access = provider.open({
        info,
        server: authority.server,
        parameters: { ...authority.parameters },
        http: { request: (request) => sender.http.request(request) },
      })
    } catch (error) {
      sender.close()
      deps.warn(
        `bot-core: ${provider.name} could not open connection "${record.id}": ${messageOf(error)}`,
      )
      throw new Error(`${provider.name} could not open this account`)
    }
    return {
      connection: { info, access },
      release: async () => {
        sender.close()
      },
    }
  }

  return async (record, signal) => {
    const { authority } = record
    switch (authority.kind) {
      case "oauth":
        return oauth(record)
      case "managed":
        return managed(record, authority, signal)
      case "credential":
        return credential(record, authority)
      case "secret":
        return secret(record)
    }
  }
}
