const EN = {
  "screen.connecting": "Connecting…",
  "screen.paused": "Paused",
  "screen.disconnected": "Disconnected",
  "screen.reconnecting": "Disconnected. Trying again in {seconds} s",
  "screen.live": "Live, in still pictures",
  "screen.late": "The picture is {seconds} s old",
  "screen.delayed": "The picture is late",
  "screen.trouble": "The picture could not be taken. Trying again",
  "screen.stopped": "Android is not running.\nIt starts when the bot needs it",
  "screen.booting": "Android is starting",
  "screen.blocked.unassigned": "This bot has no phone",
  "screen.blocked.route": "Confirm the phone's network first",
  "screen.blocked.network": "The phone is offline",
  "screen.blocked.out-of-service": "The phone is out of service",
  "screen.blocked.pillow": "Pictures need Pillow for Python",
  "screen.takenAt": "Taken at {time}",
  "screen.alt": "The screen of the device",
  "screen.reconnect": "Reconnect",
}

export type MessageKey = keyof typeof EN

const JA: { readonly [Key in MessageKey]: string } = {
  "screen.connecting": "接続しています…",
  "screen.paused": "一時停止中",
  "screen.disconnected": "切断しました",
  "screen.reconnecting": "切断しました。{seconds} 秒後に再接続します",
  "screen.live": "表示中（静止画）",
  "screen.late": "更新が遅れています（{seconds} 秒前の画面）",
  "screen.delayed": "更新が遅れています",
  "screen.trouble": "画面を取得できませんでした。やり直しています",
  "screen.stopped": "Android は停止中です。\nボットが使うときに起動します",
  "screen.booting": "Android が起動しています",
  "screen.blocked.unassigned": "このボットには端末がありません",
  "screen.blocked.route": "先に端末の通信経路を確認してください",
  "screen.blocked.network": "端末は通信停止中です",
  "screen.blocked.out-of-service": "端末は故障中か廃止済みです",
  "screen.blocked.pillow": "画面の表示には Python の Pillow が必要です",
  "screen.takenAt": "{time} に取得",
  "screen.alt": "端末の画面",
  "screen.reconnect": "再接続",
}

export const SCREEN_EN: Readonly<Record<string, string>> = EN
export const SCREEN_JA: Readonly<Record<string, string>> = JA
