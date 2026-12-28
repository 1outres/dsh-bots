import type { ConnectionAccounts } from "@loutres/dsh-connectors/contract"
import type { BotWelcomeAccounts } from "../../shared/onboarding"

export interface WelcomeAccounts {
  current(): BotWelcomeAccounts
  subscribe(listener: () => void): () => void
}

export function welcomeAccountsOf(
  accounts: Pick<ConnectionAccounts, "providers" | "connections">,
): BotWelcomeAccounts {
  return {
    offered: accounts.providers().length > 0,
    connected: accounts.connections().some((connection) => connection.status === "active"),
  }
}

export function createWelcomeAccounts(
  accounts: Pick<ConnectionAccounts, "providers" | "connections" | "subscribe">,
): WelcomeAccounts {
  return {
    current: () => welcomeAccountsOf(accounts),
    subscribe: (listener) => accounts.subscribe(listener),
  }
}
