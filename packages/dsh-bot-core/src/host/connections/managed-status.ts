import type {
  BotConnectionProvider,
  BotManagedConnectionProvider,
  ManagedAccountState,
} from "../../connector-contract"
import type { ConnectionStatus } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { storageClosed } from "../storage/lifetime"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import type { ConnectionStore } from "./store"
import { messageOf } from "./texts"

export interface ManagedStatusDeps {
  providers: Pick<ConnectionProviders, "list" | "subscribe">
  store: Pick<ConnectionStore, "list" | "setStatus">
  warn(message: string): void
}

export interface ManagedStatus {
  start(): () => void
  subscribeReadiness(listener: (providerId: string) => void): () => void
}

interface Watched {
  readonly provider: BotManagedConnectionProvider<unknown>
  readonly offs: readonly (() => void)[]
}

export function connectionStatusOf(
  state: ManagedAccountState,
  providerName: string,
): { readonly status: ConnectionStatus; readonly reason?: ConnectorText } {
  switch (state.kind) {
    case "active":
      return { status: "active" }
    case "signed-out":
      return { status: "needs-reauth", reason: { en: state.reason } }
    case "missing":
      return { status: "revoked", reason: { en: `${providerName} no longer has this account` } }
    case "failing":
      return { status: "error", reason: { en: state.reason } }
  }
}

const isManaged = (
  provider: BotConnectionProvider,
): provider is BotManagedConnectionProvider<unknown> => provider.kind === "managed"

export function createManagedStatus(deps: ManagedStatusDeps): ManagedStatus {
  const watched = new Map<string, Watched>()
  const listeners = new Set<(providerId: string) => void>()
  const changed = (providerId: string) => {
    for (const listener of [...listeners]) listener(providerId)
  }
  const records = (provider: BotManagedConnectionProvider<unknown>, subject?: string) =>
    deps.store
      .list()
      .filter(
        (record) =>
          record.provider === provider.id &&
          record.authority.kind === "managed" &&
          (subject === undefined || record.account.subject === subject),
      )
  const write = (provider: BotManagedConnectionProvider<unknown>, record: ConnectionRecord) => {
    let state: ManagedAccountState
    try {
      state = provider.accounts.read(record.account.subject)
    } catch (error) {
      deps.warn(
        `bot-core: could not read the state of connection "${record.id}" at ${provider.name}: ${messageOf(error)}`,
      )
      return
    }
    const { status, reason } = connectionStatusOf(state, provider.name)
    deps.store.setStatus(record.id, status, reason).catch((error: unknown) => {
      if (storageClosed(error)) return
      deps.warn(
        `bot-core: could not save the status of connection "${record.id}": ${messageOf(error)}`,
      )
    })
  }
  const reconcile = (provider: BotManagedConnectionProvider<unknown>, subject?: string) => {
    if (provider.readiness.read().state !== "ready") return
    for (const record of records(provider, subject)) write(provider, record)
  }
  const sync = () => {
    const current = new Map(
      deps.providers
        .list()
        .filter(isManaged)
        .map((provider) => [provider.id, provider]),
    )
    const touched: string[] = []
    for (const [id, entry] of [...watched]) {
      if (current.get(id) === entry.provider) continue
      for (const off of entry.offs) off()
      watched.delete(id)
      touched.push(id)
    }
    for (const [id, provider] of current) {
      if (watched.has(id)) continue
      watched.set(id, {
        provider,
        offs: [
          provider.readiness.subscribe(() => {
            reconcile(provider)
            changed(id)
          }),
          provider.accounts.subscribe((subject) => reconcile(provider, subject)),
        ],
      })
      reconcile(provider)
      touched.push(id)
    }
    for (const id of new Set(touched)) changed(id)
  }
  return {
    start() {
      const off = deps.providers.subscribe(sync)
      sync()
      return () => {
        off()
        for (const entry of watched.values()) for (const unsubscribe of entry.offs) unsubscribe()
        watched.clear()
      }
    },
    subscribeReadiness(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
