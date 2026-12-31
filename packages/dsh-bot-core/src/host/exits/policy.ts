import type { BotRouteRecord } from "../../shared/exits"

export type HostTrafficRefusal = (botId: string) => string | undefined

export function hostTrafficRefusal(record: BotRouteRecord | undefined): string | undefined {
  if (record === undefined) {
    return "the bot has no route stored, so nothing may connect from the DSH Host for it"
  }
  return record.route.kind === "direct"
    ? undefined
    : "the bot uses a VPN exit, so nothing may connect from the DSH Host for it"
}
