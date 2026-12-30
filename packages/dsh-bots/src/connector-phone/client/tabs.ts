import type { PoolState } from "./pool-session"

export const PHONE_TABS = ["screen", "manage"] as const
export type PhoneTab = (typeof PHONE_TABS)[number]

export function firstTab({ pool, botId }: Pick<PoolState, "pool" | "botId">): PhoneTab | null {
  if (pool === null || botId === null) return null
  const lent = pool.phones.some((phone) => phone.botId === botId && phone.stage === "leased")
  return lent ? "screen" : "manage"
}
