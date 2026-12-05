import type {
  BotConnectorConnection,
  BotConnectorRun,
  BotConnectorSenders,
  BotConnectorTool,
  BotConnectorToolDefinition,
  OAuthAccess,
} from "@1outres/dsh-bot-core"

export type Parameters = BotConnectorTool["parameters"]

export function toolsFor<H = OAuthAccess>() {
  return {
    tool<const S extends Parameters>(
      definition: BotConnectorTool<S, BotConnectorRun<H>>,
    ): BotConnectorToolDefinition<BotConnectorRun<H>> {
      return definition as BotConnectorToolDefinition<BotConnectorRun<H>>
    },
  }
}

export function connectionOf<H>(run: BotConnectorRun<H>): BotConnectorConnection<H> {
  const connection = run.connection
  if (connection === undefined) throw new Error("this tool runs only as one of the accounts")
  return connection
}

export function accountEmail<H>(run: BotConnectorRun<H>): string {
  const email = connectionOf(run).info.account.email
  if (email === undefined) throw new Error("the account has no email address")
  return email
}

export function sendersOf<H>(run: BotConnectorRun<H>): BotConnectorSenders {
  if (run.senders === undefined) throw new Error("the account's sender policy is not available")
  return run.senders
}
