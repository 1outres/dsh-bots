# ボットの Main の入力欄（Main composer） 仕様

状態: `feat/main-composer` で実装。

## 目的

ボットの **Main セッション** の画面では、DSH の composer（`conversation.composer.bar`）の代わりに bot-core の入力欄を出す。
Web UI から書いたものは DSH の composer からセッションへ直接入るのではなく、**チャネルのメッセージと同じ道（bot-core の入力ゲート）** を通って Main に届く。

- composer の下の統計（ターン数・ステップ数・tok/s、トークン数・キャッシュヒット率）とコンテキストのメーター（「4%」）を出さない。
- `/`（コマンド・スキル）と `@`（ファイル・セッションの参照）のメニューを出さない。Main ではスラッシュコマンドを使わない。
- 画像とファイルを添付できる（選択・貼り付け・ドロップ）。
- 入力ゲート（`MainController.admit`）を通るので、「長い無操作のあと」の切り替えなど Main の判断が Web の入力の前にも働く（docs/specs/bot-main-rotation.md §8 の制約を解消）。

## 1. 範囲

- 対象は **現在の Main**（`BotView.mainSessionId`）を Web UI のメインの表示で開いているときだけ（`showsCurrentMain`）。
  ボットの他のセッション、復元した過去の Main、管理しているワークスペースのセッションは DSH の composer のまま。
- ボットの他のセッションでは、これまでどおり DSH の composer のモデル・権限の席を空にする（`client/wiring/composer-seats.ts`）。Main では bar ごと置き換わるのでその席は描かれない。
- Interaction composer（質問・承認・プランレビュー、`conversation.composer` の chain）は変えない。chain が選んだときは DSH の Factory が bar ごと（この入力欄も）隠すので、従来どおり Interaction composer が優先される。
- DSH の `conversation.input.dock` は bar の外にある。Main では、その中の QueueDock（inbox に溜まったメッセージ）は出さない。まだ読まれていないメッセージは Main のタイムラインの `pending` が出す（docs/specs/bot-main-view.md §7）。dock のほかの項目（ゴールなど）はそのまま出る。
- 同じ dock に、管理中のセッションの待っているカードも出す（docs/specs/bot-managed-sessions.md §10.10）。

## 2. コントラクト（`shared/main-input.ts`、Remote `botMainInput`）

```ts
interface BotMainInputApi {
  watch(botId, signal?): AsyncIterable<MainInputState>
  stage(botId, request: { draft; name; mediaType?; bytes }): Promise<MainStageResult>
  append(botId, attachmentId, offset: number, data: string /* base64 */): Promise<MainAppendResult>
  discard(botId, attachmentId): Promise<{ discarded: boolean }>
  send(
    botId,
    submission: { requestId; text; attachments: readonly string[] },
  ): Promise<MainSendResult>
  stop(botId, requestId): Promise<MainStopResult>
  readPending(botId, itemId): Promise<MainPendingResult>
  discardPending(botId, itemId): Promise<MainPendingResult>
}
interface MainInputState {
  botId
  mainSessionId?
  activity: "idle" | "running"
  limits: {
    maxCount
    maxFileBytes
    maxMessageBytes
    chunkBytes
    images?: { mediaTypes; maxImageBytes; maxImagesPerMessage; maxMessageImageBytes }
  }
}
type MainSendResult =
  | { sent: true; sessionId; mode: "queue" | "steer" }
  | { sent: false; failure: MainInputFailure }
interface MainInputFailure {
  code: MainInputFailureCode
  message: string
  values: MainInputFailureValues[code]
}
```

- 送信・停止・質問への回答・コネクターのアクションの承認／却下は、クライアントが作る requestId（UUID）を持つ。Host はボットごとに直近 10 分かつ 200 件まで、受け付けて処理した結果（送信成功、停止コマンドの成功、回答の受付、承認／却下の受領）だけを requestId とともに覚え、同じ ID の 2 回目以降は処理せず 1 回目の結果を返す（`host/idempotency.ts`）。処理中の同じ ID は同じ処理の完了を待つ。拒否（`sent: false`、`ok: false`、`accepted: false`）は何も起きていないので覚えず、条件を直して同じ ID で送り直せば改めて処理する。送信の ID は DSH の prompt の requestId として渡し、`user/message` の `source.rpcId` に残る。Main のタイムラインの `person` と `pending` はそれを `requestId` として返す。
- `send` の失敗はコードと値で返す。`stop` の失敗も `MainInputFailure`（`stop-failed` など）で返し、Host の英語の文は表示しない。待っているメッセージの読み出し（`readPending`）は inbox から取り出して steer し、新しいターンを始めて読ませる。`discardPending` は inbox から取り除く。無くなった後は `unknown-pending` を返す。
- 呼び出し元は DSH のオーナー（`invocation.peer.principal.kind === "owner"`）だけ。それ以外は `not-owner`（`watch` は失敗する）。リストに無いボットは `unknown-bot`。
- 失敗のコード `MainInputFailureCode` はチャネルの `BotDeliveryFailureCode` に `not-owner` / `unknown-bot` / `unknown-attachment` / `incomplete-attachment` を足したもの。
  添付の断りはさらに `too-large`（1 つのファイル。名前・大きさ・上限）、`too-large-total`（画像だけ、または添付全体の合計。合計と上限）、`too-many-images`（1 通の画像の枚数。上限）に分ける。
- 失敗はコードと値（`values`）で返す。値はファイル名・大きさ・上限・個数の上限。`message` は Host の英語の説明で、チャネルはそのまま表示する。Web のクライアントは表示せず、コードと値から自分の言語で文を組む（§5）。
- `watch` は Main が替わったとき（レジストリの変更）と Main の Agent の `agent/status` で流れる。

### 添付の受け渡し（ステージング）

ゲートウェイの uplink は流量制御が無く 256 KiB で溢れるので、添付は **単発の呼び出しを分けて** 送る。

1. 選んだ（貼った・落とした）時点で `stage` する。`draft` は入力欄の下書きごとの id（送るたびに新しくする）。Host は、同じ下書きにすでにステージしてあるものと合わせて（再読み込みや別のタブが残したものは数えない）、チャネルの添付と同じ規則
   （`planAttachments`: 個数・ファイル・画像・1 通の合計、画像は DSH の `attachments.imageLimits`）で申告の大きさを確かめ、だめならその場で断る。
2. `append` で Host の上限 `chunkBytes`（512 KiB）以下の大きさで順に送る。クライアントは 1 ファイルを約 32 チャンクに分ける大きさ（最小 16 KiB、上限 512 KiB）にする。gateway の fetch には送信バイトの進捗が無いため、チャンクを細かくして、届いたバイト数で進捗が進むようにする。`offset` が受け取った量と違う、申告より大きい、チャンクが大きすぎるものは断る。
3. `send` が添付の id を挙げる。全部そろっていなければ `incomplete-attachment` / `unknown-attachment`。届けられたら Host はそれらを捨てる。
   届けられなかったときは残すので、そのまま送り直せる。
4. 外した添付は `discard`。触られないまま 1 時間（`MAIN_INPUT_STAGING_TTL_MS`）たったものは次の操作のときに捨てる（`host/main-input/staging.ts`、純粋な遷移 `stageIn` / `appendIn` / `resolveIn` / `sweep` とそれを持つストア）。

- ステージは Host のメモリだけ（ボットごとに 1 通の上限まで）。DSH を再起動すると消える。

## 3. Host の道（チャネルと同じ）

`host/channels/delivery.ts` の `deliverToMain` をチャネル（`host/channels/conversation.ts`）と Web（`host/main-input/panel.ts`）の両方が使う。

```
プリセットの確認（会話を再開する前に、環境の作成・更新中なら `vm-updating`、プリセットが未登録なら realizer の理由を持つ `preset-unavailable` で断る）
→ 入力ゲート（mains.admit: メンテナンス・長い無操作の切り替えの判断）→ その時点の Main → vault の shield（inbound-message）
→ composePrompt（画像は画像の部分にし、画像もファイルもボットの環境の .inbox/<時刻>-<出どころ>/ に保存して「Attached files, saved in your workspace:」の段落。docs/specs/bot-managed-operator.md §4.2）
→ sessionController.prompt（idle なら queue、実行中はボットの設定 busyDelivery: steer / queue）
```

- プリセットの確認は `host/preset/availability.ts` が realizer の登録状態と環境の状態から行う。`vm-updating` はボットの VM を作成・更新中であることだけを伝え、画面やチャネルの言語で表示する。`preset-unavailable` は realizer の `problem` に「The bot's Agent preset is not ready: 」を付けた文を `message` に、`problem` を `values.problem` に入れる。ボットのプリセットを使わない旧 Main は断らない。どちらもメッセージをためたり、同じ `requestId` で自動的に送り直したりしない。

- 出どころ（`MainInputSource`）: チャネルは `{ id: channelId, attachments: そのチャネルの能力 }` とヘッダ行、Web は `{ id: "web", attachments: { maxCount, maxBytes: maxFileBytes } }` で **ヘッダ行なし**。
  ボットのプロンプトの「ヘッダの無いメッセージは Web UI のオーナーが書いたもの」（`host/prompt/texts.ts`）がそのまま当てはまり、Main のタイムラインでも経路「Web UI」のオーナーとして出る。
- 本文が空で添付だけのときも、保存先の段落が text の部分になる（画像も保存するため）。添付があってボットの環境が使えないときは、画像だけでも断る。
- 停止は `stop` → チャネルの `/stop` と同じコマンド（`createCommandRunner` の `stop`: 実行中なら `sessionController.cancel`）。DSH は止めるときに inbox を残す（`keepInbox`）ので、待っているメッセージは steer で入ってまだ読まれていないもの（nextStep）も含めて消えない。止めたあとはすぐには動かず、次に届いたメッセージで始まるターンの最初のステップでまとめて読まれる。クライアントは停止の応答が無くても、Main の activity が idle になったら成功として扱い、失敗と表示しない。
- 実行中の送信: チャネルと同じく、ボットの設定 `busyDelivery`（`BotView.busyDelivery`。新しいボットと、この設定より前からあるボットは `steer`）の mode で届ける。queue なら DSH の inbox（nextTurn）に入り、DSH の QueueDock に出て、今のターンの後に読まれる。steer なら inbox の nextStep に入り、次のステップで読まれる。DSH はターンを終える前に nextStep を確かめるので、steer で入ったメッセージはそのターンの中で読まれる。
- 画像の上限の読み取り、コマンド、配送は `credentials` を待たずに Host の起動時に用意する（チャネルの接続だけが `credentials` を待つ）。

## 4. Main のタイムライン

- Web から届いたメッセージは header の無い `user` メッセージなので、`personTextOf`（`host/main-view/origin.ts`）が作者 `web` とし、
  末尾の「Attached files, saved in your workspace:」の段落を添付ファイルに変換する（以前はヘッダのあるチャネルのメッセージだけ）。画像は `image` ブロックのまま。

## 5. Client

| ファイル                             | 役割                                                                                                                                                                                                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client/main-input/client.ts`        | Remote の薄い包み                                                                                                                                                                                                                                                 |
| `client/main-input/draft.ts`         | 下書き（本文・添付とその状態）の純粋な遷移、`sendableOf`                                                                                                                                                                                                          |
| `client/main-input/state.ts`         | 入力欄の状態（接続・下書き・送信中・停止中・お知らせ）の純粋な遷移、`availabilityOf`、`actionsOf`（主ボタンと、実行中に下書きがあるときの停止ボタン）                                                                                                             |
| `client/main-input/draft-texts.ts`   | 下書きの本文をボットごとにブラウザ（localStorage、`dsh-bots:main-drafts`）へ保存・復元する（`persistent-value.ts`）                                                                                                                                               |
| `client/main-input/draft-records.ts` | 下書きの requestId・本文・添付（ステージ済みの attachmentId を含む）をボットごとにブラウザ（`dsh-bots:main-draft-records`）へ保存・復元する。requestId は保存した本文と添付の内容に結び付ける                                                                     |
| `shared/bytes.ts`                    | 大きさの表示（B / KiB / MiB / GiB）。Host の上限と同じ 1024 区切りで、Host の文と client の文で共有する                                                                                                                                                           |
| `client/main-input/keys.ts`          | Enter の判定 `keyIntent`（IME の変換中 `isComposing` / keyCode 229 では送らない。Shift / Alt / Ctrl / Meta + Enter は改行。タッチ端末 `(pointer: coarse)` では Enter は改行で、送信はボタンのみ）                                                                 |
| `client/main-input/uploads.ts`       | `stage` → `append` の分割送信（ファイルの大きさに合わせたチャンク）、途中で断られたら `discard`（後片付けの失敗で元のエラーを置き換えない）                                                                                                                       |
| `client/main-input/failure-text.ts`  | 失敗のコードと値から、表示する文を i18n で組む（Host の英語の `message` は使わない）。呼び出しの失敗は「結果が分からない」、接続が切れていると分かっているときは「接続の問題」に分け、Host のコントラクトの拒否はコードごとに表示する（`client/failure-kind.ts`） |
| `client/main-input/model.ts`         | ボットごとのモデル。購読がある間だけ `watch` を追う（`followStream` で再接続）                                                                                                                                                                                    |
| `client/main-input/MainComposer.tsx` | 描画                                                                                                                                                                                                                                                              |
| `client/wiring/main-composer.ts`     | `conversation.composer.bar` を `BOT_SESSION_PRIORITY` で、現在の Main を表示している間だけ登録（`createSlotRegistration`、登録先 `mainComposer`。断られたら Bots の欄に出す）                                                                                     |

- **下書き** はボットごと（その時点の Main ごと）にプラグインが読み込まれている間持つ。セッションを切り替えても戻ってくれば残っている。ローテーションで Main が替わっても同じボットの下書き。本文・requestId・アップロード済みの添付（attachmentId）はボットごとにブラウザに保存し、ページを再読み込みしても戻る（送れたら消す）。requestId は保存した本文と添付の内容に結び付ける。送信を一度でも試したあとに本文か添付が変わったら新しい requestId にし、復元時も保存した本文と添付が一致するときだけ保存した requestId を使う（古い記録に本文が無い場合は新しい ID にする）。再読み込みで復元できない添付（アップロード途中や失敗のまま）は外し、「再読み込みで外れた添付があります。」と一度知らせる。復元した添付は Host のステージに残っていればそのまま送れる（1 時間で消える）。
- **送信**: Enter（IME の確定は除く。タッチ端末では Enter は改行）か送信ボタン。押したら必ずモデルに渡し、送れないときは理由をお知らせに出す（添付がアップロード中、失敗した添付があるなど）。送信中は本文を読み取り専用にし、ボタンは回転。届いたら下書きを空にする。下書きの内容ごとに requestId を持ち、応答が 15 秒来ないとき、またはリモートの呼び出し自体が失敗したときは「送信を確認しています…」、その後も確認できなければ「届いたか確認できませんでした。もう一度送っても重複しません。」と出し、再送は同じ requestId で行う。Main のタイムライン（`person` か `pending`）に同じ `requestId` が現れたら成功として下書きとお知らせを消す。Host のコントラクトが拒否（`sent: false`）を返した場合は下書きを残して理由をお知らせに出し（本文を変えると消える）、同じ requestId のまま再送できる（Host は拒否を覚えない）。送信を試したあとに本文か添付を変更すると、次の送信は新しい requestId になる（古い requestId のメッセージがタイムラインにあっても新しい下書きを消さない）。リモート呼び出しの失敗は拒否ではなく結果が分からないものとして扱い、拒否の文や「内部の失敗」は出さない。
  Enter は送信ボタンが無効でもモデルに渡すので、理由は必ず出る。
- **送信ボタンの見た目**: 無効にするのは「送るものが無い」「入力欄が使えない（接続中・Main が無い・Factory の blocked）」ときだけ。添付がアップロード中・失敗のときは有効なままにし、押したら理由を出す（無効にすると押しても何も起きず、理由を伝えられないため）。接続が切れている間、送信ボタンは無効にして「接続を待っています」と示す。
- **失敗の理由**: クライアントがコードと値から自分の言語で組む（`failure-text.ts`）。1 つのファイルが大きすぎるときは「{name} は {size} で、上限の {limit} を超えています。」、合計は「添付の合計が…」、枚数は「添付は {limit} 個までです。」「画像は {limit} 枚までです。」。ファイル名や大きさを文にできないコードは短い一文にする。Host の英語の `message` は出さない。Host のコントラクトの拒否はそのコードの文にする。リモート呼び出し自体の失敗（`RemoteCallError`、`gateway/*` のコード、例外）は拒否ではなく「結果が分からない」として扱い、接続が切れていると分かっている場合だけ「接続の問題」と分けて表示する。送信・停止では確認中の表示にして、タイムライン（送信は `requestId`、停止は activity）で結果を確かめる。質問への回答の呼び出し失敗は「回答を確認しています…」にし、相互作用が answered になれば成功、確認時間内に answered にならなければ「回答が届いたか確認できませんでした。もう一度送っても重複しません。」と出して、同じ requestId で再試行できる。承認の呼び出し失敗も同じ requestId のまま再試行できる未確認の文にする。
- **ボタン**: 実行中で下書き（本文か添付）が空なら主ボタンが停止（■）、それ以外は送信（↑）。実行中でも下書きがあれば送信（届け方は §3）で、停止（■）は送信の左に並ぶ。停止はいつでも押せる。停止の呼び出しが失敗したときは「停止を確認しています…」とし、activity が idle になれば成功として消し、running のままなら「停止したか確認できませんでした。もう一度停止してください。」と出す。
- **添付**: ＋ボタン（ファイル選択、複数）、貼り付け（クリップボードのファイル）、カードへのドロップ。画像は 56px のサムネイル、ほかは高さ 56px のチップ（名前と大きさの 2 行）。アップロード中は %、失敗は赤い縁と「失敗」。失敗した添付は理由を画面に書き（チップの下の行）、再試行できるものには「やり直す」を出す。再試行は選んだ File をモデルが持っておき、同じ下書きに `stage` し直す。再試行できるかは Host の失敗のコードで決める（`isRetryableFailure`: `unknown-attachment` / `incomplete-attachment` / `environment-unavailable` / `save-failed`、通信の失敗も再試行できる。`too-large` / `too-many-attachments` / `too-many-images` / `too-large-total` / `unreadable` などは出さない）。× は見た目が小さくても 24px の当たり判定。ドラッグ中はカードの中に「ドロップして添付」を出す。
  「やり直す」は、入力欄が「再接続しています…」の間でも、最後に受け取った上限で `stage` し直す（監視のストリームが戻るのを待たない。呼び出しが失敗すれば通信の失敗として、またやり直せる）。
- **無効・ブロック**: Factory の `disabled` / `blocked`（理由をプレースホルダーに）に従う。接続中・再接続中・Main が無い・つながらないときも、下書きの編集・添付の選択と削除はできる（止めるのは送信だけ）。切断の復帰でフォーカスを動かさない。送信できないときに出す「接続を待っています」のお知らせは、接続が戻ったら自動で消す（× で消すこともできる）。接続の状態表示はシェル（ヘッダの下）に任せ、入力欄の上には出さない。

## 6. 見た目

ui-design.md「Composer」。DSH の composer のカード（`InputBar.module.css`）の寸法とトークンをそのまま使う: 幅は `--dsh-composer-card-max-width`、
`--dsw-specific-input-major`、radius panel、soft elevation、本文 14px / 24px、最大の高さ `--dsh-composer-text-max-height`、
左に 28px の＋、右に 34px の送信（info fill）。統計の行とメーターは無いので、カードの下は 12px の余白だけ。
本文の高さは CSS の `field-sizing: content` で内容に合わせて伸ばし、`--dsh-composer-text-max-height` と、見えている高さ（`window.visualViewport.height`）の 40% の小さい方で止める。キーボードが出て画面が低いときも、入力欄がヘッダや最新のメッセージを覆わない。入力欄の枠の拡大は CSS の `::after` / 実寸だけで行い、JS で高さを測り直さない（高さが一瞬縮むとスクロール枠の位置がずれ、履歴が隠れるため）。

- `(pointer: coarse)` のときは、送信・停止・添付の追加・添付の削除の当たり判定を 44px 以上にする（見た目の大きさは変えない）。

## 7. 制約

- Web から送ったメッセージは DSH の `user` メッセージとして記録されるので、DSH の QueueDock では編集・削除・steer ができる（DSH の inbox の操作）。
- 送ったメッセージがタイムラインに出るのはターンの最初のメッセージとして足されたとき（queue で実行中に送ったものは今のターンの後）。それまでは DSH の QueueDock に出る。
- ステージした添付は Host のメモリにあり、DSH の再起動で使えなくなる。ページの再読み込みでは、保存した attachmentId で復元できる。復元した添付が Host のステージに無い場合（Host の再起動や 1 時間の期限切れ）は、送信時に `unknown-attachment` として断られる。
- 通信が切れたまま失敗した添付は、Host のステージに残る（`discard` が届かない）。同じ下書きの個数と合計の上限をしばらく使うが、触られないまま 1 時間で消える。
