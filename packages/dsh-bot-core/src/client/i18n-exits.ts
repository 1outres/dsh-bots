export const EXITS_EN = {
  "exits.title": "VPN exits",
  "exits.loading": "Loading the VPN exits…",
  "exits.unavailable": "The VPN exits are unavailable: {message}",
  "exits.badge.quarantined": "A VPN exit was stopped because it may leak",
  "exits.support": "VPN exits",
  "exits.support.none": "No bot environment is installed",
  "exits.support.unsupported":
    "VPN exits work on Incus only. A VM host with Proxmox VE cannot use them.",
  "exits.support.unavailable": "The VM host cannot be read: {reason}",
  "exits.check": "Check now",
  "exits.networks": "Networks for bots",
  "exits.networks.detail":
    "{free} of {total} are free. Each bot with an exit needs one. The administrator of the VM host adds them (docs/specs/bot-exit.md).",
  "exits.networks.unconfirmed":
    "The administrator has not confirmed the VM host's rules for {networks}. Bots cannot use these networks (docs/specs/bot-exit.md).",
  "exits.image.missing":
    "The VM host has no image for the exits, and this version names none to download. Build it first (docs/specs/bot-exit.md).",
  "exits.image.downloadable":
    "The image for the exits is downloaded when a bot uses an exit for the first time.",
  "exits.image.misconfigured":
    "The mirror of the image for the exits is set wrong, so no gateway can be made. Set exitImageBaseUrl (an http or https URL) and exitImageManifestSha256 together, or neither.",
  "exits.devices": "Mullvad devices",
  "exits.devices.detail":
    "{count} of {limit} devices of one account, with old keys you did not remove yet. DSH does not see the other devices of the account.",
  "exits.users.count": "{count} of {limit} places, phones included",
  "exits.gateway": "Gateway",
  "exits.gateway.detail":
    "The VM {vm}. Make it again when it does not recover, or to use a newer image.",
  "exits.rebuild": "Make again",
  "exits.rebuild.title": "Make the gateway of {exit} again?",
  "exits.rebuild.description":
    "Every bot of this exit has no network for a few minutes. They do not use the usual line. The key and the IP stay.",
  "exits.key.checking":
    "DSH is trying the new key ({relay}). The bots of this exit have no network until it is done. If the key does not work, DSH goes back to the earlier key.",
  "exits.key.failed": "The new key does not work",
  "exits.key.failed.detail":
    "{reason}. DSH went back to the earlier key. If the VPN server is new ({relay}), the administrator runs the command below first. Then try again.",
  "exits.key.retry": "Try again",
  "exits.key.cancel": "Drop the new key",
  "exits.retired": "Old key",
  "exits.retired.detail":
    "DSH does not use this key any more, but it still works at Mullvad and takes one of 5 devices. Sign in at mullvad.net, open Devices, and remove the device with this public key.",
  "exits.retired.title": "Did you remove the old key at Mullvad?",
  "exits.retired.description": "DSH cannot remove it for you. The public key is {key}",
  "exits.retired.accept": "I removed it",
  "exits.route.fullExit": "{exit} (full)",
  "exits.route.noNetwork":
    "The VM host has no free network, so this bot cannot use an exit. Its administrator must add one (docs/specs/bot-exit.md).",
  "exits.limits":
    "With a VPN exit, the bot's VM and its Android emulator use the VPN. Web search, web fetch, connectors that run on the DSH Host and sessions in DSH Workspaces cannot be used. A real phone (phone) uses the same VPN once its network is set up on the VM host (docs/specs/bot-phone.md). Model APIs, Discord, Matrix and password managers still use the usual line. So do Host tools the administrator allowed (allowedHostTools), sessions in DSH Workspaces that already run, and any other bot this bot asks for help when that bot is on the usual line.",
  "exits.state": "State",
  "exits.state.absent": "Not started",
  "exits.state.absent.detail": "It starts when a bot uses it.",
  "exits.state.checking": "Checking",
  "exits.state.up": "Working",
  "exits.state.down": "Not working",
  "exits.state.quarantined": "Stopped",
  "exits.address": "Exit IP",
  "exits.relay": "VPN server",
  "exits.users": "Bots",
  "exits.users.none": "No bot uses it",
  "exits.phones": "Real phones",
  "exits.acl": "Before the first use",
  "exits.acl.detail":
    "The administrator runs what this command prints on the VM host. Do it again after the VPN server changes.",
  "exits.copy": "Copy",
  "exits.copied": "Copied",
  "exits.key": "Key",
  "exits.replace": "Replace the key",
  "exits.replace.title": "New key for {exit}",
  "exits.remove": "Remove",
  "exits.remove.title": "Remove {exit}?",
  "exits.remove.description":
    "DSH deletes the exit's VM and its key. The key still works at Mullvad until you remove its device there.",
  "exits.remove.accept": "Remove",
  "exits.clear": "Use again",
  "exits.clear.title": "Use {exit} again?",
  "exits.clear.description":
    "DSH stopped this exit because it may leak. Continue only after you know the cause. DSH checks it again before a bot uses it.",
  "exits.clear.accept": "Use again",
  "exits.add.title": "Add an exit",
  "exits.add.action": "Add",
  "exits.form.name": "Name",
  "exits.form.config": "WireGuard configuration",
  "exits.form.config.detail":
    "Paste the file from Mullvad's site. Make it with the kill switch off. DSH keeps the key in its credential store.",
  "exits.form.cancel": "Cancel",
  "exits.route": "Network route",
  "exits.route.label": "Route",
  "exits.route.none": "Not recorded",
  "exits.route.direct": "Usual line",
  "exits.route.stoppedExit": "{exit} (stopped)",
  "exits.route.quarantined":
    "The exit was stopped because it may leak, so the bot was stopped: {reason}",
  "exits.route.missing":
    "The route of this bot is not recorded, so its VM does not start. Choose one.",
  "exits.route.held":
    "The VM was stopped because the bot may leave the VPN: {reason}. To go on, check the same route again below.",
  "exits.route.down": "The exit does not work, so the bot cannot be used now: {reason}",
  "exits.recheck": "Check again",
  "exits.recheck.label": "Check this route again",
  "exits.recheck.title": "Check the route of {bot} again?",
  "exits.recheck.exit":
    "DSH takes back the hold and starts the VM on the same VPN exit. It stops the bot again if it may leave the VPN. Find the cause first.",
  "exits.recheck.direct":
    "DSH starts the VM on the direct route. If the VM is still on an exit, it leaves it.",
  "exits.abandoned":
    "The gateway on the earlier VM host ({hosts}) could not be locked and may still use this key. Stop or delete the VM {vm} there. Until then DSH does not use this exit.",
  "exits.abandoned.title": "Is the earlier gateway stopped?",
  "exits.abandoned.description":
    "Continue only after you stopped or deleted the VM {vm} on the earlier VM host. Two gateways with one key disturb each other.",
  "exits.abandoned.accept": "I stopped it",
  "exits.shared": "The same IP as {bots}.",
  "exits.switch.title": "Change the route of {bot}?",
  "exits.switch.direct": "The VM restarts and uses the usual line. Running work stops.",
  "exits.switch.exit":
    "The VM stops now, and starts again on the VPN. Running work stops. While the exit does not work, the VM stays stopped and does not go back to the usual line.",
  "exits.switch.accept": "Change",
} as const

export const EXITS_JA: Record<keyof typeof EXITS_EN, string> = {
  "exits.title": "VPN の出口",
  "exits.loading": "VPN の出口を読み込んでいます…",
  "exits.unavailable": "VPN の出口を表示できません: {message}",
  "exits.badge.quarantined": "漏れの疑いで止めた VPN の出口があります",
  "exits.support": "VPN の出口",
  "exits.support.none": "ボットの環境が入っていません",
  "exits.support.unsupported":
    "VPN の出口は Incus だけで使えます。Proxmox VE の VM ホストでは使えません。",
  "exits.support.unavailable": "VM ホストを読めません: {reason}",
  "exits.check": "今すぐ確認",
  "exits.networks": "ボット用の網",
  "exits.networks.detail":
    "{total} 本のうち {free} 本が空いています。出口を使うボット 1 台に 1 本要ります。増やすのは VM ホストの管理者です（docs/specs/bot-exit.md）。",
  "exits.networks.unconfirmed":
    "VM ホストの規則を管理者がまだ確認していない網があります: {networks}。確認するまで使えません（docs/specs/bot-exit.md）。",
  "exits.image.missing":
    "VM ホストに出口用のイメージがなく、この版にはダウンロード先もありません。先に作ってください（docs/specs/bot-exit.md）。",
  "exits.image.downloadable":
    "出口用のイメージは、ボットが初めて出口を使うときにダウンロードします。",
  "exits.image.misconfigured":
    "出口用のイメージの取得元の設定が誤っているため、ゲートウェイを作れません。exitImageBaseUrl（http か https の URL）と exitImageManifestSha256 は、両方を設定するか、どちらも空にしてください。",
  "exits.devices": "Mullvad の端末の枠",
  "exits.devices.detail":
    "1 契約 {limit} 台のうち {count} 台分です。まだ消していない古い鍵も含みます。同じ契約のほかの端末は、DSH からは見えません。",
  "exits.users.count": "実機も含めて {limit} 台中 {count} 台",
  "exits.gateway": "ゲートウェイ",
  "exits.gateway.detail":
    "VM {vm} です。直らないときと、新しいイメージに替えるときに作り直します。",
  "exits.rebuild": "作り直す",
  "exits.rebuild.title": "{exit} のゲートウェイを作り直しますか？",
  "exits.rebuild.description":
    "この出口のボットは、数分間通信できません。通常の回線には出ません。鍵と IP は変わりません。",
  "exits.key.checking":
    "新しい鍵（{relay}）を試しています。終わるまで、この出口のボットは通信できません。使えなければ元の鍵に戻します。",
  "exits.key.failed": "新しい鍵を使えませんでした",
  "exits.key.failed.detail":
    "{reason}。元の鍵に戻しました。VPN サーバー（{relay}）が新しい場合は、先に下のコマンドを管理者が実行してから、もう一度試してください。",
  "exits.key.retry": "もう一度試す",
  "exits.key.cancel": "新しい鍵をやめる",
  "exits.retired": "古い鍵",
  "exits.retired.detail":
    "DSH はもう使いませんが、Mullvad ではまだ有効で、5 台の枠を 1 つ使います。mullvad.net にログインし、端末の一覧でこの公開鍵の端末を消してください。",
  "exits.retired.title": "古い鍵を Mullvad で消しましたか？",
  "exits.retired.description": "DSH からは消せません。公開鍵は {key} です。",
  "exits.retired.accept": "消しました",
  "exits.route.fullExit": "{exit}（満員）",
  "exits.route.noNetwork":
    "VM ホストに空いている網がないため、このボットは出口を使えません。管理者が網を足す必要があります（docs/specs/bot-exit.md）。",
  "exits.limits":
    "VPN の出口を使うのは、ボットの VM と Android エミュレーターです。Web 検索、Web ページの取得、DSH のホストで動くコネクター、DSH のワークスペースのセッションは使えなくなります。実機（phone）は、VM ホストに端末の網を用意すると同じ VPN を使います（docs/specs/bot-phone.md）。モデルの API、Discord、Matrix、パスワード管理は通常の回線のままです。管理者が許可したホストのツール（allowedHostTools）、すでに動いている DSH ワークスペースのセッション、通常の回線を使う別のボットに頼んだ作業も、通常の回線を使います。",
  "exits.state": "状態",
  "exits.state.absent": "未起動",
  "exits.state.absent.detail": "ボットが使うときに起動します。",
  "exits.state.checking": "確認中",
  "exits.state.up": "使えます",
  "exits.state.down": "不通",
  "exits.state.quarantined": "停止中",
  "exits.address": "出口の IP",
  "exits.relay": "VPN サーバー",
  "exits.users": "使っているボット",
  "exits.users.none": "なし",
  "exits.phones": "実機",
  "exits.acl": "使い始める前の準備",
  "exits.acl.detail":
    "このコマンドが表示する内容を、管理者が VM ホストで実行します。VPN サーバーを変えたときも、もう一度実行します。",
  "exits.copy": "コピー",
  "exits.copied": "コピーしました",
  "exits.key": "鍵",
  "exits.replace": "鍵を差し替える",
  "exits.replace.title": "{exit} の新しい鍵",
  "exits.remove": "削除",
  "exits.remove.title": "{exit} を削除しますか？",
  "exits.remove.description":
    "出口の VM と鍵を削除します。Mullvad 側の鍵は残るので、Mullvad のサイトで端末を消してください。",
  "exits.remove.accept": "削除",
  "exits.clear": "再び使う",
  "exits.clear.title": "{exit} を再び使いますか？",
  "exits.clear.description":
    "漏れの疑いで止めた出口です。原因がわかってから進めてください。ボットが使う前に、もう一度確認します。",
  "exits.clear.accept": "再び使う",
  "exits.add.title": "出口を追加",
  "exits.add.action": "追加",
  "exits.form.name": "名前",
  "exits.form.config": "WireGuard の設定",
  "exits.form.config.detail":
    "Mullvad のサイトで作ったファイルの中身を貼り付けます。kill switch はオフにして作ってください。鍵は DSH の認証情報の保管場所に置きます。",
  "exits.form.cancel": "キャンセル",
  "exits.route": "通信の経路",
  "exits.route.label": "経路",
  "exits.route.none": "記録なし",
  "exits.route.direct": "通常の回線",
  "exits.route.stoppedExit": "{exit}（停止中）",
  "exits.route.quarantined": "漏れの疑いで出口を止めたため、ボットも止めました: {reason}",
  "exits.route.missing":
    "このボットの経路の記録がないため、VM を起動しません。経路を選んでください。",
  "exits.route.held":
    "VPN の外に出る疑いがあるため、VM を止めました: {reason}。続けるには、下のボタンで同じ経路をもう一度確かめてください。",
  "exits.route.down": "出口が不通のため、今はボットを使えません: {reason}",
  "exits.recheck": "もう一度確かめる",
  "exits.recheck.label": "この経路でもう一度確かめる",
  "exits.recheck.title": "{bot} の経路をもう一度確かめますか？",
  "exits.recheck.exit":
    "保留を解き、同じ VPN の出口で VM を起動します。VPN の外に出る疑いがあれば、もう一度止めます。先に原因を調べてください。",
  "exits.recheck.direct":
    "通常の回線で VM を起動します。VM がまだ出口につながっていれば、出口から外します。",
  "exits.abandoned":
    "前の VM ホスト（{hosts}）のゲートウェイを止められませんでした。まだこの鍵を使っているかもしれません。前のホストで VM {vm} を止めるか削除してください。それまで、この出口は使いません。",
  "exits.abandoned.title": "前のゲートウェイを止めましたか？",
  "exits.abandoned.description":
    "前の VM ホストで VM {vm} を止めるか削除してから進めてください。1 つの鍵を 2 台で使うと、通信が不安定になります。",
  "exits.abandoned.accept": "止めました",
  "exits.shared": "{bots} と同じ IP になります。",
  "exits.switch.title": "{bot} の経路を変えますか？",
  "exits.switch.direct": "VM を再起動し、通常の回線を使います。実行中の作業は止まります。",
  "exits.switch.exit":
    "VM をすぐに止め、VPN で起動し直します。実行中の作業は止まります。出口が使えない間は VM を止めたままにし、通常の回線には戻しません。",
  "exits.switch.accept": "変える",
}
