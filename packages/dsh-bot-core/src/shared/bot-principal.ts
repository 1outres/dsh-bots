export const BOT_PRINCIPAL_KIND = "dsh-bot"

export type BotPrincipalVia = "main" | "peer"

export interface BotPrincipal {
  readonly kind: typeof BOT_PRINCIPAL_KIND
  readonly botId: string
  readonly via: BotPrincipalVia
}

export const botPrincipal = (botId: string, via: BotPrincipalVia): BotPrincipal => ({
  kind: BOT_PRINCIPAL_KIND,
  botId,
  via,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export function botPrincipalOf(value: unknown): BotPrincipal | undefined {
  if (!isRecord(value) || value.kind !== BOT_PRINCIPAL_KIND) return undefined
  const { botId, via } = value
  if (typeof botId !== "string" || botId === "") return undefined
  if (via !== "main" && via !== "peer") return undefined
  return botPrincipal(botId, via)
}

export function botOfUserSource(source: unknown): string | undefined {
  if (!isRecord(source) || source.kind !== "user") return undefined
  return botPrincipalOf(source.principal)?.botId
}
