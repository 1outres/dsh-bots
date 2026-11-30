import type {
  BotConnectorConnection,
  BotConnectorRun,
  BotConnectorSenders,
  BotConnectorTool,
  BotConnectorToolDefinition,
  OAuthAccess,
} from "@1outres/dsh-bot-core"

export type Parameters = BotConnectorTool["parameters"]

export function toolsFor<A = undefined, H = OAuthAccess>() {
  return {
    tool<const S extends Parameters>(
      definition: BotConnectorTool<S, A, H>,
    ): BotConnectorToolDefinition<A, H> {
      return definition as BotConnectorToolDefinition<A, H>
    },
  }
}

export function connectionOf<A, H>(run: BotConnectorRun<A, H>): BotConnectorConnection<H> {
  const connection = run.connection
  if (connection === undefined) throw new Error("this tool runs only as one of the bot's accounts")
  return connection
}

export function accountEmail<A, H>(run: BotConnectorRun<A, H>): string {
  const email = connectionOf(run).info.account.email
  if (email === undefined) throw new Error("the account has no email address")
  return email
}

export function sendersOf<A, H>(run: BotConnectorRun<A, H>): BotConnectorSenders {
  if (run.senders === undefined) throw new Error("the account's sender policy is not available")
  return run.senders
}
