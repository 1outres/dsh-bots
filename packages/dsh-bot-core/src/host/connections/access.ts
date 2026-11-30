import type { BotConnectorConnection } from "../../connector-contract"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import { type ConnectionStore, connectionInfo } from "./store"
import { messageOf, notReadyReason, statusProblem } from "./texts"
import type { ConnectionTokens } from "./tokens"

export interface ConnectionAccessDeps {
  providers: Pick<ConnectionProviders, "get">
  store: Pick<ConnectionStore, "get">
  tokens: Pick<ConnectionTokens, "accessToken">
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

export function createConnectionAccess(deps: ConnectionAccessDeps): OpenConnection {
  return async (record, signal) => {
    const info = connectionInfo(record)
    const { authority } = record
    if (authority.kind === "oauth") {
      return {
        connection: {
          info,
          access: {
            token: (options?: { readonly refresh?: boolean }) =>
              deps.tokens.accessToken(record.id, options),
          },
        },
        release: async () => {},
      }
    }
    const provider = deps.providers.get(record.provider)
    if (provider === undefined) {
      throw new Error(`the provider "${record.provider}" is not registered now`)
    }
    if (provider.kind !== "managed") {
      throw new Error(`${provider.name} does not keep this account; sign it in again`)
    }
    const current = deps.store.get(record.id)
    if (current === undefined) throw new Error("the account is no longer connected")
    if (current.status !== "active") {
      throw new Error(statusProblem("this account", current.status, current.statusReason))
    }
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
        connection: { info, access: opening.access },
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
}
