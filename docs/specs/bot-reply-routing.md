# 返信の宛先（書いた場所に返す）仕様

状態: `feat/reply-routing` で実装する。

## 目的

今は、ボットの Main の返信・提示したファイル・ターンの知らせ（入力中、失敗、停止）を、つながっているすべてのチャネルのホームに送っている（`host/channels/feed.ts` の `createMainFeed` → `outlets.publish`）。
これを **メッセージを書いた場所にだけ返す** に変える。Web UI の Main のタイムラインには、今どおりすべてが出る（docs/specs/bot-main-view.md）。

## 1. 宛先の決め方

- ターンごとに **宛先の集合** を持つ（`host/channels/routing.ts`）。ターン中に Main に足された人のメッセージ（`user/message`、`surfaceOp: "append"`、`source.kind === "user"`）の出どころ（チャネルの id、または Web）を集めたもの。steer で途中から入ったメッセージの出どころも、入った時点から足す。宛先は `host/channels/targets.ts` の `ChannelTargets`（全チャネル、またはチャネルの id の集合。空ならどこにも送らない）。
- 宛先の集合に Web しか無い（Web UI から書いた）ターンは、どのチャネルにも送らない。
- 人のメッセージが 1 つも無いターン（notice で始まったターン: スケジュール、コネクターのイベント、ハートビートなど）は、今どおりすべてのチャネルに送る。
- 出どころの記録が無い人のメッセージ（§2 の対応が無いもの）は、人のメッセージが無いものとして数える（宛先の集合を変えない。まだ決まっていなければ全チャネル）。
- 人のメッセージか notice かは `source.kind` と `source.form`（`host/channels/routing.ts` の `messageRoleOf`）で決める。notice はそのターンの宛先を全チャネルにする（すでに人が決めていても全チャネル）。
- DSH がターンに足すシステムのメッセージ（`source.kind === "runtime-context"` など、notice でも人のメッセージでもないもの）は、宛先を変えず、入力中の知らせも出さない。
- 宛先の集合は、そのターンの返信（`reply`）、提示したファイル（`file`）、ターンの知らせ（`turn`）に使う。`channel sequence` と `outlets` は、出力と一緒に宛先を運び、宛先のチャネルにだけ出す（`outlets.publishTargets`、`outlets.fileTargets`、`outlets.sendFile`）。
  どこにも送らないターン（Web UI から書いたターン）では、提示したファイルもチャネルに出さず、届かなかったことの知らせも出さない。
- ターンの知らせの `started`（入力中）は、宛先が決まる最初のメッセージが足されたときに 1 度だけ送る（今は `turn/start` で送っている）。
- 質問・承認・プランレビュー・コネクターのアクション・ログイン情報の漏洩のカード（`publishTo` で送っているもの）は変えない。

## 2. 出どころの記録

- ログの `user/message` の `source` には経路が入らない（`{ kind: "user", rpcId, clientTimeZone }`）。`source.rpcId` は、bot-core が `sessionController.prompt` に渡した `requestId`。
- `deliverToMain`（`host/channels/delivery.ts`）が `requestId` を作り、`requestId → 出どころ`（`{ kind: "channel", channelId }` または `{ kind: "web" }`）をボットごとに記録する（`host/channels/origins.ts`。Host のメモリ）。記録するのは `sessionController.prompt` を呼ぶ前で、断られたら消す。ログの `user/message` が届いたときに記録が必ずあるようにするため。
  receipt に `requestId` を足す。
- 記録はボットごとに最後の 1000 件だけ持つ。ボットの Main が替わったら（`replaceMain`）そのボットの記録を捨て、ボットが消えたら捨てる。
- feed は `user/message` の `source.rpcId` でこの記録を引く。

## 3. 混ざったターン

A から始まり、実行中に B から steer で入ったターンは、B のメッセージが足された後の返信を A と B の両方に送る。それより前の返信は A にだけ届いている。

## 4. 届かなかった返信の記録

- `outlets` は、チャネルに出せなかったとき（`connection.receive` が失敗）に、今の警告に加えて `{ botId, channelId, output, message, at }` を知らせる。ファイルは `connection.receive` を通らないので、`sendFile` の `FileDelivery` が `too-large` または `failed` になったときにも同じことを知らせる。
- 返信（`output.kind === "reply"`）は `reply.id` ごとに、提示したファイルは今の `FileDelivery` のとおりに（名前、大きさ、説明、理由）、ボットごとの記録（`host/channels/undelivered.ts`）に残す。bot-core の storage（`UNDELIVERED_DOMAIN` の `records`）に、ボットごとに最後の 200 件。同じ返信・同じファイルが同じチャネルでまた失敗したら、その 1 件を新しい時刻と理由で置き換える。
- 記録は購読できる（`subscribe((botId) => …)`）。ボットが消えたら、そのボットの記録を消す。Main のタイムラインは、返信の `undelivered`（チャネルの表示名、理由、時刻）としてこれを出す（docs/specs/bot-main-view.md §7）。
- 提示したファイルの知らせ（`host/channels/presented-notice.ts`）は、宛先がチャネルごとに変わるので「つながっているすべてのチャネル」ではなく「チャネル」と言う。

## 5. ボットへの説明（`host/prompt/texts.ts`）

- Main の説明の「what you write here is delivered to the chat channels connected to you」と、`MESSAGES` を、§1 の規則に合わせて直す: 返信は、そのターンにメッセージを書いた人がいるチャネルにだけ届く。Web UI から書かれたメッセージへの返信は Web UI にだけ出る。notice で始まったターンの返信は、つながっているすべてのチャネルに届く。
- `ask_user_question` で選択肢を出すときは `options: [{ label, description? }]` に書くこと（`options_template` などほかの名前は無く、黙って捨てられる）を一言足す。

## 6. テスト

- feed の宛先: Web だけ、チャネル 1 つ、混ざったターン、notice のターン、記録の無いメッセージ（`packages/dsh-bot-core/test/channels-routing.test.ts`）。
- `started` の送り先と時期（同じファイル）。
- 届かなかった返信の記録と購読、200 件で古いものから消えること（`packages/dsh-bot-core/test/channels-undelivered.test.ts`）。
- 出どころの記録: チャネルからのメッセージ、Web UI からのメッセージ、断られたプロンプト（`channels-conversation.test.ts`、`main-input-panel.test.ts`）。
