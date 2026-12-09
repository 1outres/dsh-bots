import type { ConnectionView } from "../../shared/connections"
import type { McpServerDefinition, McpToolLoadSource } from "../../shared/mcp-servers"
import type { McpLoadBot } from "./load-bots"

export type McpLoadPlace = "host" | "account" | "bot"

export type McpLoadMissing = "account" | "bot" | "bot-account"

export interface McpLoadAccount {
  readonly id: string
  readonly label: string
}

export interface McpLoadOptions {
  readonly bots: readonly McpLoadBot[]
  readonly accounts: readonly ConnectionView[]
}

export interface McpLoadPick {
  readonly botId?: string
  readonly connectionId?: string
}

export type McpLoadPlan =
  | { readonly place: "host"; readonly source: McpToolLoadSource }
  | {
      readonly place: "account"
      readonly accounts: readonly McpLoadAccount[]
      readonly connectionId: string | undefined
      readonly source: McpToolLoadSource | undefined
    }
  | {
      readonly place: "bot"
      readonly bots: readonly McpLoadBot[]
      readonly botId: string | undefined
      readonly accounts: readonly McpLoadAccount[] | undefined
      readonly connectionId: string | undefined
      readonly source: McpToolLoadSource | undefined
    }

export function loadPlaceOf(server: McpServerDefinition): McpLoadPlace {
  switch (server.transport.kind) {
    case "http":
      return server.auth.kind === "none" ? "host" : "account"
    case "stdio":
      return "bot"
  }
}

const chosen = (ids: readonly string[], picked: string | undefined): string | undefined =>
  picked !== undefined && ids.includes(picked) ? picked : ids[0]

const accountOf = (connection: ConnectionView): McpLoadAccount => ({
  id: connection.id,
  label: connection.label,
})

function botPlan(
  server: McpServerDefinition,
  options: McpLoadOptions,
  pick: McpLoadPick,
): Extract<McpLoadPlan, { place: "bot" }> {
  const { bots } = options
  const botId = chosen(
    bots.map((bot) => bot.id),
    pick.botId,
  )
  const withAccounts = server.transport.kind === "stdio" && server.transport.accountEnv.length > 0
  if (!withAccounts) {
    return {
      place: "bot",
      bots,
      botId,
      accounts: undefined,
      connectionId: undefined,
      source: botId === undefined ? undefined : { kind: "bot", botId },
    }
  }
  const draft = server.state === "draft"
  const accounts =
    botId === undefined
      ? []
      : options.accounts
          .filter((connection) => draft || connection.bots.includes(botId))
          .map(accountOf)
  const connectionId = chosen(
    accounts.map((account) => account.id),
    pick.connectionId,
  )
  return {
    place: "bot",
    bots,
    botId,
    accounts,
    connectionId,
    source:
      botId === undefined || connectionId === undefined
        ? undefined
        : { kind: "bot", botId, connectionId },
  }
}

export function loadPlanOf(
  server: McpServerDefinition,
  options: McpLoadOptions,
  pick: McpLoadPick,
): McpLoadPlan {
  switch (loadPlaceOf(server)) {
    case "host":
      return { place: "host", source: { kind: "host" } }
    case "account": {
      const accounts = options.accounts.map(accountOf)
      const connectionId = chosen(
        accounts.map((account) => account.id),
        pick.connectionId,
      )
      return {
        place: "account",
        accounts,
        connectionId,
        source: connectionId === undefined ? undefined : { kind: "account", connectionId },
      }
    }
    case "bot":
      return botPlan(server, options, pick)
  }
}

export function loadMissingOf(plan: McpLoadPlan): McpLoadMissing | undefined {
  switch (plan.place) {
    case "host":
      return undefined
    case "account":
      return plan.accounts.length === 0 ? "account" : undefined
    case "bot":
      if (plan.bots.length === 0) return "bot"
      return plan.accounts?.length === 0 ? "bot-account" : undefined
  }
}
