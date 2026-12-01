import { type BotsSnapshot, botSessionIds } from "../shared/bots"
import { muteBotSessions, type NotifyMuteHost } from "../shared/notify-mute"

export interface BotsSnapshotSource {
  snapshot(): BotsSnapshot
}

export function wireHostNotifyMute(host: NotifyMuteHost, bots: BotsSnapshotSource): void {
  muteBotSessions(host, { getSnapshot: () => botSessionIds(bots.snapshot()) })
}
