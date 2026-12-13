import type { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import { bitwardenProvider } from "./provider"
import { httpsTransport } from "./server/transport"

export const name = "bot-vault-bitwarden"
export const inject = ["bot"]

export function apply(ctx: Context): void {
  const bot = ctx.get("bot") as Bot
  const provider = bitwardenProvider({
    transport: httpsTransport,
    secret: bot.vaultKit().secret,
    now: () => Date.now(),
  })
  ctx.effect(() => bot.registerVaultProvider(provider), "bot-vault-bitwarden: provider")
}
