import type { BotChannelText } from "@loutres/dsh-bot-core"
import type { MatrixApi } from "./matrix"

export interface BotAccount {
  readonly userId: string
  readonly serverName: string
  readonly api: MatrixApi
}

export interface MatrixIdentity {
  readonly channelId: string
  readonly tokenRefused: BotChannelText
  readonly syncs: "every-room" | "home-only"
  connect(signal: AbortSignal): Promise<BotAccount>
  isBot(userId: string): boolean
}
