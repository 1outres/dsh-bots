const EN = {
  title: "Real phones",
  "tab.screen": "Screen",
  "tab.manage": "Manage phones",
  "leave.question":
    "Leaving the screen hands the phone back to the bot and stops what you are sending.",
  "leave.confirm": "Hand back and go",
  "status.connecting": "Connecting…",
  "status.disconnected": "Disconnected",
  reconnect: "Reconnect",
  empty:
    "There is no phone yet. Add one to the settings of the bot-connector-phone plugin, then set it up here.",
  mine: "This bot",
  "stage.setup": "To be set up",
  "stage.reset": "Factory reset needed",
  "stage.free": "Free",
  "stage.leased": "Lent",
  "stage.kept": "Released, data kept",
  "stage.broken": "Broken",
  "stage.retired": "Retired",
  "bot.leased": "Used by {bot}",
  "bot.kept": "Holds the data of {bot}",
  "bot.next": "Goes to {bot} next",
  "bot.out": "Belongs to {bot}",
  "link.open": "Online",
  "link.closed": "Offline",
  "link.unmanaged": "Network left to you during setup",
  "link.unknown": "Network state unknown",
  "connection.ready": "Connected",
  "connection.absent": "Not connected",
  "connection.unauthorized": "USB debugging not allowed",
  "connection.offline": "Not answering",
  "connection.booting": "Starting",
  "connection.none": "Not checked yet",
  battery: "Battery {level}%",
  network: "Wi-Fi {ssid}, VLAN {vlan}",
  unlisted: "Not in the plugin's settings any more",
  "hint.setup":
    "Set the phone up, allow USB debugging for this Host, and join only the Wi-Fi network above. Then finish the setup here.",
  "hint.reset":
    "It still holds an earlier bot's data. Reset it to factory settings and set it up again, then finish the setup here.",
  "hint.route":
    "The phone stays offline until you confirm that its VLAN leads to this bot's own network. Nothing checks this for you.",
  "hint.exit":
    "This bot uses a VPN exit. DSH connects the phone to the exit's gateway and checks it. The phone stays offline until that is done.",
  "guard.missing":
    "Lend this phone only to a bot you trust. It does not restrict {names}, so the bot can connect it around the VPN. DSH takes it offline when a check finds that, but not before.",
  "guard.unread":
    "Lend this phone only to a bot you trust. DSH could not read what is restricted on it: {reason}",
  "act.ready": "Finish setup",
  "act.assign": "Lend to this bot",
  "act.unreserve": "Do not lend next",
  "act.route": "VLAN is connected",
  "act.release": "Take back, keep data",
  "act.erase": "Give the data up",
  "act.break": "Mark as broken",
  "act.retire": "Retire",
  "act.restore": "Put back into service",
  "act.detach": "Stop chasing this phone",
  "confirm.release": "The bot can no longer use the phone. Its data stays.",
  "confirm.erase": "The phone can then only be used after a factory reset, which deletes the data.",
  "confirm.assign":
    "It holds another bot's data. It must be reset to factory settings first, which deletes the data.",
  "confirm.trust":
    "This bot uses a VPN exit. Lend the phone only to a bot you trust: a bot can change the phone's settings and connect it around the VPN. DSH takes it offline when a check finds that, but not before.",
  "confirm.break": "No bot can use the phone until you put it back.",
  "confirm.detach":
    "Only for a phone that is broken or gone. The pool could not take it offline and stops trying, so make sure yourself that it is off. Another phone can then use its id.",
  "confirm.retire": "No bot can use the phone until you put it back.",
  cancel: "Cancel",
  waiting: "Waiting for a phone",
  decline: "Remove",
}

export type MessageKey = keyof typeof EN

const JA: { readonly [Key in MessageKey]: string } = {
  title: "実機",
  "tab.screen": "画面",
  "tab.manage": "端末の管理",
  "leave.question": "画面を離れると、操作をボットに返し、送信中の文字も止まります。",
  "leave.confirm": "返して移る",
  "status.connecting": "接続しています…",
  "status.disconnected": "切断しました",
  reconnect: "再接続",
  empty:
    "端末がまだありません。bot-connector-phone プラグインの設定に端末を追加してから、ここで準備してください。",
  mine: "このボット",
  "stage.setup": "準備中",
  "stage.reset": "初期化待ち",
  "stage.free": "空き",
  "stage.leased": "割り当て中",
  "stage.kept": "解放済み（データあり）",
  "stage.broken": "故障",
  "stage.retired": "廃止",
  "bot.leased": "{bot} が使用中",
  "bot.kept": "{bot} のデータを保持",
  "bot.next": "次は {bot} に割り当て",
  "bot.out": "{bot} の端末",
  "link.open": "通信中",
  "link.closed": "通信停止中",
  "link.unmanaged": "準備中のため通信は制御していません",
  "link.unknown": "通信の状態は不明",
  "connection.ready": "接続済み",
  "connection.absent": "未接続",
  "connection.unauthorized": "USB デバッグが未許可",
  "connection.offline": "応答なし",
  "connection.booting": "起動中",
  "connection.none": "未確認",
  battery: "電池 {level}%",
  network: "Wi-Fi {ssid}、VLAN {vlan}",
  unlisted: "プラグインの設定から外れています",
  "hint.setup":
    "端末の初期設定を済ませ、このホストからの USB デバッグを許可し、上の Wi-Fi だけに接続してください。終わったら「準備完了」を押します。",
  "hint.reset":
    "前のボットのデータが残っています。端末を出荷時の状態に戻して初期設定をやり直してから、「準備完了」を押してください。",
  "hint.route":
    "端末の VLAN がこのボット専用のネットワークにつながっていることを確認するまで、通信は止めたままです。この確認は自動では行われません。",
  "hint.exit":
    "このボットは VPN の出口を使います。DSH が端末を出口のゲートウェイにつなぎ、経路を確かめます。終わるまで通信は止めたままです。",
  "guard.missing":
    "信頼できるボットにだけ貸してください。この端末では {names} が禁止されていないため、ボットの操作で VPN の外に接続できます。確認で見つかれば通信を止めますが、それまでの通信は防げません。",
  "guard.unread":
    "信頼できるボットにだけ貸してください。端末で何が禁止されているかを読めませんでした: {reason}",
  "act.ready": "準備完了",
  "act.assign": "このボットに割り当て",
  "act.unreserve": "次の割り当てを取り消す",
  "act.route": "VLAN の接続を確認した",
  "act.release": "解放（データは残す）",
  "act.erase": "データを破棄",
  "act.break": "故障にする",
  "act.retire": "廃止する",
  "act.restore": "元に戻す",
  "act.detach": "この端末を切り離す",
  "confirm.release": "ボットは端末を使えなくなります。データは残ります。",
  "confirm.erase": "次に使うには端末の初期化が必要になり、データは消えます。",
  "confirm.assign":
    "別のボットのデータが残っています。先に端末の初期化が必要になり、データは消えます。",
  "confirm.trust":
    "このボットは VPN の出口を使います。信頼できるボットにだけ貸してください。ボットは端末の設定を変えて、VPN の外に接続できます。確認で見つかれば通信を止めますが、それまでの通信は防げません。",
  "confirm.break": "元に戻すまで、どのボットも端末を使えません。",
  "confirm.detach":
    "壊れた端末や手元にない端末のための操作です。通信を止められないまま追跡をやめるので、電源が切れていることを自分で確かめてください。その後、同じ ID で別の端末を使えます。",
  "confirm.retire": "元に戻すまで、どのボットも端末を使えません。",
  cancel: "やめる",
  waiting: "空き待ち",
  decline: "取り消す",
}

export const en: Readonly<Record<string, string>> = EN
export const ja: Readonly<Record<string, string>> = JA
