import type { Bot } from "@1outres/dsh-bot-core"
import type { Context } from "@deepseek-ai/cordis"
import { protonConnector } from "./connector"
import type { ProtonRuntime } from "./runtime"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface ProtonMount {
  readonly bot: Bot
  readonly runtime: ProtonRuntime
  now(): number
  newId(): string
  warn(message: string): void
}

export function mountProton(ctx: Context, deps: ProtonMount): void {
  ctx.effect(() => deps.bot.registerConnectionProvider(deps.runtime.provider), "proton: provider")
  ctx.effect(
    () => deps.bot.registerConnector(protonConnector({ now: deps.now, newId: deps.newId })),
    "proton: connector",
  )
  ctx.effect(() => {
    deps.runtime.start()
    return () =>
      deps.runtime.stop().catch((error: unknown) => {
        deps.warn(`bot-connector-proton: could not stop Proton Mail Bridge: ${messageOf(error)}`)
      })
  }, "proton: bridge")
}
