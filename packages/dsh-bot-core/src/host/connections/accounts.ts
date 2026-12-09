import { connectionName } from "../../shared/connections"
import type { BotConnectorAccount, ConnectorJson, ConnectorSubject } from "../../shared/connectors"
import type { CatalogConnector } from "../connectors/catalog"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import type { ConnectionStore } from "./store"
import { notReadyReason, statusProblem } from "./texts"

export type AccountResolution =
  | { readonly ok: true; readonly connection: ConnectionRecord }
  | { readonly ok: false; readonly reason: string }

export interface ConnectorAccounts {
  of(subject: ConnectorSubject, connector: CatalogConnector): readonly BotConnectorAccount[]
  usable(subject: ConnectorSubject, connector: CatalogConnector): readonly ConnectionRecord[]
  resolve(
    subject: ConnectorSubject,
    connector: CatalogConnector,
    account: string,
  ): AccountResolution
  pinned(
    subject: ConnectorSubject,
    connector: CatalogConnector,
    connectionId: string,
  ): AccountResolution
  problem(subject: ConnectorSubject, connector: CatalogConnector): string | undefined
  list(
    subject: ConnectorSubject,
    connector: CatalogConnector,
  ): { readonly text: string; readonly data: ConnectorJson }
}

const grants = (record: ConnectionRecord, connector: CatalogConnector) =>
  record.services.includes(connector.id)

interface OwnerWords {
  readonly owner: string
  readonly Owner: string
  readonly add: string
  readonly settings: string
}

const OWNER_WORDS: Readonly<Record<ConnectorSubject["kind"], OwnerWords>> = {
  bot: {
    owner: "this bot",
    Owner: "This bot",
    add: "connect",
    settings: "the bot's Connectors settings",
  },
  workspace: {
    owner: "this Workspace",
    Owner: "This Workspace",
    add: "assign",
    settings: "the Workspace's settings in dsh-bots",
  },
}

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
      case "secret":
        return undefined
      case "managed": {
        const readiness = provider.readiness.read()
        return readiness.state === "ready" ? undefined : notReadyReason(provider.name, readiness)
      }
    }
  }
  const assigned = (subject: ConnectorSubject, connector: CatalogConnector) => {
    const provider = connector.connections?.provider
    return provider === undefined
      ? []
      : store.assigned(subject).filter((record) => record.provider === provider)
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
  const names = (subject: ConnectorSubject, connector: CatalogConnector) =>
    assigned(subject, connector)
      .map((record) => connectionName(record))
      .join(", ")

  return {
    of: (subject, connector) =>
      assigned(subject, connector).map((record) => ({
        connectionId: record.id,
        label: record.label,
        ...(record.account.email === undefined ? {} : { email: record.account.email }),
        method: record.authority.kind,
        status: record.status,
        granted: grants(record, connector),
      })),
    usable: (subject, connector) =>
      assigned(subject, connector).filter((record) => check(record, connector).ok),
    resolve(subject, connector, account) {
      const words = OWNER_WORDS[subject.kind]
      const wanted = account.trim().toLowerCase()
      const mine = assigned(subject, connector)
      if (mine.length === 0) {
        return {
          ok: false,
          reason: `${words.owner} has no ${connector.name} account; the user ${words.add}s one in ${words.settings}`,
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
          reason: `no account "${account}" of ${words.owner}; its accounts: ${names(subject, connector)}`,
        }
      }
      if (matches.length > 1) {
        return {
          ok: false,
          reason: `"${account}" names several accounts; use the email: ${names(subject, connector)}`,
        }
      }
      return check(match, connector)
    },
    pinned(subject, connector, connectionId) {
      const record = store.get(connectionId)
      if (record === undefined || !store.isAssigned(subject, connectionId)) {
        return {
          ok: false,
          reason: `the account it was made as is no longer assigned to ${OWNER_WORDS[subject.kind].owner}`,
        }
      }
      return check(record, connector)
    },
    problem(subject, connector) {
      if (connector.connections === undefined) return undefined
      const unusable = providerProblem(connector)
      if (unusable !== undefined) return unusable
      const words = OWNER_WORDS[subject.kind]
      const mine = assigned(subject, connector)
      if (mine.length === 0) return `${words.add} an account in ${words.settings}`
      const verdicts = mine.map((record) => check(record, connector))
      if (verdicts.every((verdict) => !verdict.ok)) {
        return `no account of ${words.owner} can be used now: ${verdicts
          .map((verdict) => (verdict.ok ? "" : verdict.reason))
          .join("; ")}`
      }
      return undefined
    },
    list(subject, connector) {
      const words = OWNER_WORDS[subject.kind]
      const rows = assigned(subject, connector).map((record) => {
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
          ? `${words.Owner} has no ${connector.name} account. Ask the user to ${words.add} one in ${words.settings}.`
          : [
              `${connector.name} accounts of ${words.owner} (pass one as "account"):`,
              ...rows.map(
                (row) =>
                  `- ${row.account}${row.label === row.account ? "" : ` ("${row.label}")`}${row.usable ? "" : ` — not usable: ${row.problem}`}`,
              ),
            ].join("\n")
      return { text, data: { accounts: rows } }
    },
  }
}
