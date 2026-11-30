import { connectionName } from "../../shared/connections"
import type { BotConnectorAccount, ConnectorJson } from "../../shared/connectors"
import type { CatalogConnector } from "../connectors/catalog"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import type { ConnectionStore } from "./store"
import { notReadyReason, statusProblem } from "./texts"

export type AccountResolution =
  | { readonly ok: true; readonly connection: ConnectionRecord }
  | { readonly ok: false; readonly reason: string }

export interface ConnectorAccounts {
  of(botId: string, connector: CatalogConnector): readonly BotConnectorAccount[]
  usable(botId: string, connector: CatalogConnector): readonly ConnectionRecord[]
  resolve(botId: string, connector: CatalogConnector, account: string): AccountResolution
  pinned(botId: string, connector: CatalogConnector, connectionId: string): AccountResolution
  problem(botId: string, connector: CatalogConnector): string | undefined
  list(
    botId: string,
    connector: CatalogConnector,
  ): { readonly text: string; readonly data: ConnectorJson }
}

const grants = (record: ConnectionRecord, connector: CatalogConnector) =>
  record.services.includes(connector.id)

export interface ConnectorAccountsDeps {
  store: Pick<ConnectionStore, "assigned" | "get" | "isAssigned">
  providers: Pick<ConnectionProviders, "get">
}

export function createConnectorAccounts(deps: ConnectorAccountsDeps): ConnectorAccounts {
  const { store } = deps
  const providerProblem = (connector: CatalogConnector): string | undefined => {
    const { connections } = connector
    if (connections === undefined) return undefined
    const provider = deps.providers.get(connections.provider)
    if (provider === undefined) return undefined
    if (provider.kind !== connections.kind) {
      return `${connector.name} uses ${connections.kind} accounts, but ${provider.name} is a ${provider.kind} provider`
    }
    switch (provider.kind) {
      case "oauth":
      case "credential":
        return undefined
      case "managed": {
        const readiness = provider.readiness.read()
        return readiness.state === "ready" ? undefined : notReadyReason(provider.name, readiness)
      }
    }
  }
  const assigned = (botId: string, connector: CatalogConnector) => {
    const provider = connector.connections?.provider
    return provider === undefined
      ? []
      : store.assigned(botId).filter((record) => record.provider === provider)
  }
  const check = (record: ConnectionRecord, connector: CatalogConnector): AccountResolution => {
    const name = connectionName(record)
    const unusable = providerProblem(connector)
    if (unusable !== undefined) return { ok: false, reason: unusable }
    if (record.status !== "active") {
      return {
        ok: false,
        reason: `${statusProblem(`the account ${name}`, record.authority.kind, record.status, record.statusReason)} (${record.status})`,
      }
    }
    if (!grants(record, connector)) {
      return {
        ok: false,
        reason: `the account ${name} has not granted ${connector.name} access; the user must sign it in again with ${connector.name} selected`,
      }
    }
    return { ok: true, connection: record }
  }
  const names = (botId: string, connector: CatalogConnector) =>
    assigned(botId, connector)
      .map((record) => connectionName(record))
      .join(", ")

  return {
    of: (botId, connector) =>
      assigned(botId, connector).map((record) => ({
        connectionId: record.id,
        label: record.label,
        ...(record.account.email === undefined ? {} : { email: record.account.email }),
        method: record.authority.kind,
        status: record.status,
        granted: grants(record, connector),
      })),
    usable: (botId, connector) =>
      assigned(botId, connector).filter((record) => check(record, connector).ok),
    resolve(botId, connector, account) {
      const wanted = account.trim().toLowerCase()
      const mine = assigned(botId, connector)
      if (mine.length === 0) {
        return {
          ok: false,
          reason: `this bot has no ${connector.name} account; the user connects one in the bot's Connectors settings`,
        }
      }
      const byEmail = mine.filter((record) => record.account.email?.toLowerCase() === wanted)
      if (byEmail.length > 1) {
        return {
          ok: false,
          reason: `"${account}" is the email of several accounts, so it cannot choose one; use the name: ${byEmail.map((record) => record.label).join(", ")}`,
        }
      }
      const matches =
        byEmail.length > 0
          ? byEmail
          : mine.filter((record) => record.label.toLowerCase() === wanted)
      const [match] = matches
      if (match === undefined) {
        return {
          ok: false,
          reason: `no account "${account}" of this bot; its accounts: ${names(botId, connector)}`,
        }
      }
      if (matches.length > 1) {
        return {
          ok: false,
          reason: `"${account}" names several accounts; use the email: ${names(botId, connector)}`,
        }
      }
      return check(match, connector)
    },
    pinned(botId, connector, connectionId) {
      const record = store.get(connectionId)
      if (record === undefined || !store.isAssigned(botId, connectionId)) {
        return { ok: false, reason: "the account it was made as is no longer assigned to this bot" }
      }
      return check(record, connector)
    },
    problem(botId, connector) {
      if (connector.connections === undefined) return undefined
      const unusable = providerProblem(connector)
      if (unusable !== undefined) return unusable
      const mine = assigned(botId, connector)
      if (mine.length === 0) return "connect an account in the bot's Connectors settings"
      const verdicts = mine.map((record) => check(record, connector))
      if (verdicts.every((verdict) => !verdict.ok)) {
        return `no account of this bot can be used now: ${verdicts
          .map((verdict) => (verdict.ok ? "" : verdict.reason))
          .join("; ")}`
      }
      return undefined
    },
    list(botId, connector) {
      const rows = assigned(botId, connector).map((record) => {
        const verdict = check(record, connector)
        return {
          account: record.account.email ?? record.label,
          label: record.label,
          usable: verdict.ok,
          ...(verdict.ok ? {} : { problem: verdict.reason }),
        }
      })
      const text =
        rows.length === 0
          ? `This bot has no ${connector.name} account. Ask the user to connect one in the bot's Connectors settings.`
          : [
              `${connector.name} accounts of this bot (pass one as "account"):`,
              ...rows.map(
                (row) =>
                  `- ${row.account}${row.label === row.account ? "" : ` ("${row.label}")`}${row.usable ? "" : ` — not usable: ${row.problem}`}`,
              ),
            ].join("\n")
      return { text, data: { accounts: rows } }
    },
  }
}
