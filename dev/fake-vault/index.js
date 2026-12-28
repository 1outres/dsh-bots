import { checkTargetContract } from "@loutres/dsh-bot-core"
import { vaultProbeConnector } from "./connector.js"
import { fakeVaultProvider } from "./provider.js"

export const name = "fake-vault"
export const inject = ["bot", "connectorHub"]

function serviceOf(ctx, name) {
  const service = ctx.get(name)
  if (service === undefined) throw new Error(`the "${name}" service is not available; inject it`)
  return service
}

export function apply(ctx) {
  const bot = serviceOf(ctx, "bot")
  const hub = serviceOf(ctx, "connectorHub")
  checkTargetContract(hub)
  const provider = fakeVaultProvider({
    secret: bot.vaultKit().secret,
    passkeys: process.env.FAKE_VAULT_PASSKEYS,
  })
  ctx.effect(() => bot.registerVaultProvider(provider), "fake-vault: provider")
  ctx.effect(() => hub.registerConnector(vaultProbeConnector), "fake-vault: vault probe connector")
}
