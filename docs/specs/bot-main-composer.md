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

## 2. コントラクト（`shared/main-input.ts`、Remote `botMainInput`）

```ts
interface BotMainInputApi {
  watch(botId, signal?): AsyncIterable<MainInputState>
  stage(botId, request: { draft; name; mediaType?; bytes }): Promise<MainStageResult>
  append(botId, attachmentId, offset: number, data: string /* base64 */): Promise<MainAppendResult>
  discard(botId, attachmentId): Promise<{ discarded: boolean }>
  send(botId, submission: { text; attachments: readonly string[] }): Promise<MainSendResult>
  stop(botId): Promise<MainStopResult>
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

- 呼び出し元は DSH のオーナー（`invocation.peer.principal.kind === "owner"`）だけ。それ以外は `not-owner`（`watch` は失敗する）。リストに無いボットは `unknown-bot`。
- 失敗のコード `MainInputFailureCode` はチャネルの `BotDeliveryFailureCode` に `not-owner` / `unknown-bot` / `unknown-attachment` / `incomplete-attachment` を足したもの。
  添付の断りはさらに `too-large`（1 つのファイル。名前・大きさ・上限）、`too-large-total`（画像だけ、または添付全体の合計。合計と上限）、`too-many-images`（1 通の画像の枚数。上限）に分ける。
- 失敗はコードと値（`values`）で返す。値はファイル名・大きさ・上限・個数の上限。`message` は Host の英語の説明で、チャネルはそのまま表示する。Web のクライアントは表示せず、コードと値から自分の言語で文を組む（§5）。
- `watch` は Main が替わったとき（レジストリの変更）と Main の Agent の `agent/status` で流れる。

### 添付の受け渡し（ステージング）

ゲートウェイの uplink は流量制御が無く 256 KiB で溢れるので、添付は **単発の呼び出しを分けて** 送る。

1. 選んだ（貼った・落とした）時点で `stage` する。`draft` は入力欄の下書きごとの id（送るたびに新しくする）。Host は、同じ下書きにすでにステージしてあるものと合わせて（再読み込みや別のタブが残したものは数えない）、チャネルの添付と同じ規則
   （`planAttachments`: 個数・ファイル・画像・1 通の合計、画像は DSH の `attachments.imageLimits`）で申告の大きさを確かめ、だめならその場で断る。
2. `append` で `chunkBytes`（512 KiB）ずつ順に送る。`offset` が受け取った量と違う、申告より大きい、チャンクが大きすぎるものは断る。
3. `send` が添付の id を挙げる。全部そろっていなければ `incomplete-attachment` / `unknown-attachment`。届けられたら Host はそれらを捨てる。
   届けられなかったときは残すので、そのまま送り直せる。
4. 外した添付は `discard`。触られないまま 1 時間（`MAIN_INPUT_STAGING_TTL_MS`）たったものは次の操作のときに捨てる（`host/main-input/staging.ts`、純粋な遷移 `stageIn` / `appendIn` / `resolveIn` / `sweep` とそれを持つストア）。

- ステージは Host のメモリだけ（ボットごとに 1 通の上限まで）。DSH を再起動すると消える。

## 3. Host の道（チャネルと同じ）

`host/channels/delivery.ts` の `deliverToMain` をチャネル（`host/channels/conversation.ts`）と Web（`host/main-input/panel.ts`）の両方が使う。

```
入力ゲート（mains.admit: メンテナンス・長い無操作の切り替えの判断）→ その時点の Main → vault の shield（inbound-message）
→ composePrompt（画像は画像の部分にし、画像もファイルもボットの環境の .inbox/<時刻>-<出どころ>/ に保存して「Attached files, saved in your workspace:」の段落。docs/specs/bot-managed-operator.md §4.2）
→ sessionController.prompt（idle なら queue、実行中はボットの設定 busyDelivery: steer / queue）
```

- 出どころ（`MainInputSource`）: チャネルは `{ id: channelId, attachments: そのチャネルの能力 }` とヘッダ行、Web は `{ id: "web", attachments: { maxCount, maxBytes: maxFileBytes } }` で **ヘッダ行なし**。
  ボットのプロンプトの「ヘッダの無いメッセージは Web UI のオーナーが書いたもの」（`host/prompt/texts.ts`）がそのまま当てはまり、Main のタイムラインでも経路「Web UI」のオーナーとして出る。
- 本文が空で添付だけのときも、保存先の段落が text の部分になる（画像も保存するため）。添付があってボットの環境が使えないときは、画像だけでも断る。
- 停止は `stop` → チャネルの `/stop` と同じコマンド（`createCommandRunner` の `stop`: 実行中なら `sessionController.cancel`）。DSH は止めるときに inbox を残す（`keepInbox`）ので、待っているメッセージは steer で入ってまだ読まれていないもの（nextStep）も含めて消えない。止めたあとはすぐには動かず、次に届いたメッセージで始まるターンの最初のステップでまとめて読まれる。
- 実行中の送信: チャネルと同じく、ボットの設定 `busyDelivery`（`BotView.busyDelivery`。新しいボットと、この設定より前からあるボットは `steer`）の mode で届ける。queue なら DSH の inbox（nextTurn）に入り、DSH の QueueDock に出て、今のターンの後に読まれる。steer なら inbox の nextStep に入り、次のステップで読まれる。DSH はターンを終える前に nextStep を確かめるので、steer で入ったメッセージはそのターンの中で読まれる。
- 画像の上限の読み取り、コマンド、配送は `credentials` を待たずに Host の起動時に用意する（チャネルの接続だけが `credentials` を待つ）。

## 4. Main のタイムライン

- Web から届いたメッセージは header の無い `user` メッセージなので、`personTextOf`（`host/main-view/origin.ts`）が作者 `web` とし、
  末尾の「Attached files, saved in your workspace:」の段落を添付ファイルに変換する（以前はヘッダのあるチャネルのメッセージだけ）。画像は `image` ブロックのまま。

## 5. Client

| ファイル                             | 役割                                                                                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client/main-input/client.ts`        | Remote の薄い包み                                                                                                                                                                                 |
| `client/main-input/draft.ts`         | 下書き（本文・添付とその状態）の純粋な遷移、`sendableOf`                                                                                                                                          |
| `client/main-input/state.ts`         | 入力欄の状態（接続・下書き・送信中・停止中・お知らせ）の純粋な遷移、`availabilityOf`、`actionsOf`（主ボタンと、実行中に下書きがあるときの停止ボタン）                                             |
| `client/main-input/draft-texts.ts`   | 下書きの本文をボットごとにブラウザ（localStorage、`dsh-bots:main-drafts`）へ保存・復元する（`persistent-value.ts`）。添付は保存しない                                                             |
| `shared/bytes.ts`                    | 大きさの表示（B / KiB / MiB / GiB）。Host の上限と同じ 1024 区切りで、Host の文と client の文で共有する                                                                                           |
| `client/main-input/keys.ts`          | Enter の判定 `keyIntent`（IME の変換中 `isComposing` / keyCode 229 では送らない。Shift / Alt / Ctrl / Meta + Enter は改行。タッチ端末 `(pointer: coarse)` では Enter は改行で、送信はボタンのみ） |
| `client/main-input/uploads.ts`       | `stage` → `append` の分割送信、途中で断られたら `discard`（後片付けの失敗で元のエラーを置き換えない）                                                                                             |
| `client/main-input/failure-text.ts`  | 失敗のコードと値から、表示する文を i18n で組む（Host の英語の `message` は使わない）。通信の失敗は短い一文                                                                                        |
| `client/main-input/model.ts`         | ボットごとのモデル。購読がある間だけ `watch` を追う（`followStream` で再接続）                                                                                                                    |
| `client/main-input/MainComposer.tsx` | 描画                                                                                                                                                                                              |
| `client/wiring/main-composer.ts`     | `conversation.composer.bar` を `BOT_SESSION_PRIORITY` で、現在の Main を表示している間だけ登録（`createSlotRegistration`、登録先 `mainComposer`。断られたら Bots の欄に出す）                     |

- **下書き** はボットごと（その時点の Main ごと）にプラグインが読み込まれている間持つ。セッションを切り替えても戻ってくれば残っている。ローテーションで Main が替わっても同じボットの下書き。本文だけはボットごとにブラウザに保存し、ページを再読み込みしても戻る（送れたら消す）。添付は Host のメモリにあるので保存せず、再読み込みで消える。
- **送信**: Enter（IME の確定は除く。タッチ端末では Enter は改行）か送信ボタン。押したら必ずモデルに渡し、送れないときは理由をお知らせに出す（添付がアップロード中、失敗した添付があるなど）。送信中は本文を読み取り専用にし、ボタンは回転。届いたら下書きを空にする。断られたら下書きを残して理由をお知らせに出す（本文を変えると消える）。
  Enter は送信ボタンが無効でもモデルに渡すので、理由は必ず出る。
- **送信ボタンの見た目**: 無効にするのは「送るものが無い」「入力欄が使えない（接続中・Main が無い・Factory の blocked）」ときだけ。添付がアップロード中・失敗のときは有効なままにし、押したら理由を出す（無効にすると押しても何も起きず、理由を伝えられないため）。
- **失敗の理由**: クライアントがコードと値から自分の言語で組む（`failure-text.ts`）。1 つのファイルが大きすぎるときは「{name} は {size} で、上限の {limit} を超えています。」、合計は「添付の合計が…」、枚数は「添付は {limit} 個までです。」「画像は {limit} 枚までです。」。ファイル名や大きさを文にできないコードは短い一文にする。Host の英語の `message` は出さない。通信の失敗（例外）は「通信に失敗しました。もう一度試してください。」。
- **ボタン**: 実行中で下書き（本文か添付）が空なら主ボタンが停止（■）、それ以外は送信（↑）。実行中でも下書きがあれば送信（届け方は §3）で、停止（■）は送信の左に並ぶ。停止はいつでも押せる。
- **添付**: ＋ボタン（ファイル選択、複数）、貼り付け（クリップボードのファイル）、カードへのドロップ。画像は 56px のサムネイル、ほかは高さ 56px のチップ（名前と大きさの 2 行）。アップロード中は %、失敗は赤い縁と「失敗」。失敗した添付は理由を画面に書き（チップの下の行）、再試行できるものには「やり直す」を出す。再試行は選んだ File をモデルが持っておき、同じ下書きに `stage` し直す。再試行できるかは Host の失敗のコードで決める（`isRetryableFailure`: `unknown-attachment` / `incomplete-attachment` / `environment-unavailable` / `save-failed`、通信の失敗も再試行できる。`too-large` / `too-many-attachments` / `too-many-images` / `too-large-total` / `unreadable` などは出さない）。× は見た目が小さくても 24px の当たり判定。ドラッグ中はカードの中に「ドロップして添付」を出す。
  「やり直す」は、入力欄が「再接続しています…」の間でも、最後に受け取った上限で `stage` し直す（監視のストリームが戻るのを待たない。呼び出しが失敗すれば通信の失敗として、またやり直せる）。
- **無効・ブロック**: Factory の `disabled` / `blocked`（理由をプレースホルダーに）に従う。接続中・Main が無い・つながらないときもプレースホルダーに理由を出して入力できない。

## 6. 見た目

ui-design.md「Composer」。DSH の composer のカード（`InputBar.module.css`）の寸法とトークンをそのまま使う: 幅は `--dsh-composer-card-max-width`、
`--dsw-specific-input-major`、radius panel、soft elevation、本文 14px / 24px、最大の高さ `--dsh-composer-text-max-height`、
左に 28px の＋、右に 34px の送信（info fill）。統計の行とメーターは無いので、カードの下は 12px の余白だけ。
本文の高さは CSS の `field-sizing: content` で内容に合わせて伸ばし、`--dsh-composer-text-max-height` で止める。JS で高さを測り直さない（高さが一瞬縮むとスクロール枠の位置がずれ、履歴が隠れるため）。

## 7. 制約

- Web から送ったメッセージは DSH の `user` メッセージとして記録されるので、DSH の QueueDock では編集・削除・steer ができる（DSH の inbox の操作）。
- 送ったメッセージがタイムラインに出るのはターンの最初のメッセージとして足されたとき（queue で実行中に送ったものは今のターンの後）。それまでは DSH の QueueDock に出る。
- ステージした添付は Host のメモリにあり、DSH の再起動やページの再読み込み（下書きが消える）で使えなくなる。
- 通信が切れたまま失敗した添付は、Host のステージに残る（`discard` が届かない）。同じ下書きの個数と合計の上限をしばらく使うが、触られないまま 1 時間で消える。
