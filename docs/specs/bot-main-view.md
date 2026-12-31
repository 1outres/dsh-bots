# ボットの Main ビュー 仕様

状態: `feat/main-view` で実装。第 2 版（§7〜§12、Web UI で出す情報を広げる）は `feat/main-view-v2-*` で実装。

## 目的

ボットの Main セッションを開いたときの会話カラムに、DSH 標準の Chat ビュー（ツール呼び出し、thinking、notice、ツール結果がすべて見える）ではなく、
**オーナーがボットとの会話を追える** チャット UI を出す。見た目は Discord を真似ず、DSH / dsh-bots のデザインに馴染ませる。
第 1 版はチャネル（Discord など）で見える情報だけを出した。第 2 版では、Web UI のオーナーに役立つものを足す: 返事を待つ間の進み具合とその中身、書いている途中の返信、まだ読まれていないメッセージ、ボットの質問とその答え、ボットが動き出したきっかけ、承認待ちのアクション、チャネルに届かなかった返信。
reasoning やツールの結果そのものは、進み具合を展開したときだけ出す。DSH 標準の Chat ビューは、シェルのメニューバーの「セッションログ」パネルからいつでも見られる。

## 1. 範囲

- 対象は **現在の Main**（`BotView.mainSessionId` のセッション）だけ。Web UI で開いた別セッションや、復元して開いた過去の Main は従来どおり DSH の Chat を出す。
- Interaction composer（質問・承認・プランレビュー）、幅の調整、hero などは DSH の `conversation.content` Factory のまま。
  bot-core は Factory の `views` 位置を差し替える（`MainConversationView`）。composer の本体（`conversation.composer.bar`）は bot-core の入力欄で、
  書いたものはチャネルと同じ入力ゲートを通って Main に届く（docs/specs/bot-main-composer.md）。
- コネクターのアクションは Actions パネル（ui-design.md）、ファイルは Files パネルのまま。

## 2. タイムラインに出すもの（`host/main-view/timeline.ts`）

セッションログ（`surfaceOp: "append"` で足されたメッセージ）をイベントごとに畳み込む純粋関数 `foldEvent` / `timelineOf`。
保存されたログもライブのイベントも同じ関数で読む。メンテナンスのターンと `stay_silent` の判定はログだけから行い、Host のメモリ上の状態（`turnSilence`、`maintenanceTurns`）には頼らない。

| 項目                           | 元になるもの                             | 規則                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 人のメッセージ `person`        | `user/message`、`source.kind === "user"` | 常に出す（メンテナンスのターン中でも）。本文の先頭行がチャネルのヘッダ（`[Discord · DM · Alice (@alice, owner)]`、`host/channels/header.ts`）なら送り主に変換して本文から外す（`host/main-view/origin.ts`）。ヘッダが無ければ Web UI のオーナー。末尾の「Attached files, saved in your workspace:」の段落（`host/channels/inbound.ts`）は、チャネルのものも Web UI の入力欄のものも添付ファイルに変換する。画像（`image` ブロック）とファイル（`file` ブロック）も添付として持つ |
| ボットの返信 `reply`           | `assistant/message`                      | text ブロックだけ（`replyOf`、`host/channels/feed.ts` と同じ）。中断された返信はその印                                                                                                                                                                                                                                                                                                                                                                                           |
| 提示されたファイル `presented` | `deliverables/presented`                 | パスと説明                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ターンの結果 `turn`            | `turn/end`                               | 失敗（`code` と内部の理由 `message`）と停止だけ。完了は出さない。`code` は DSH のエラーコード、または `TOOL_REGISTRY_UNAVAILABLE`（DSH 再起動でツールの登録が外れたとき）、`BLOCKED`、`MAX_TOKENS`、分からなければ `UNKNOWN`。利用者向けの文はクライアントが `code` から作り、`message` は「詳細」に畳む                                                                                                                                                                         |

第 2 版で足す項目は §7。出さないもの: reasoning とツール呼び出しと結果（進み具合の展開だけで出す、§8）、システムの指示（最初のあいさつの指示 `bot`、記憶の書き出し `bot-main`）、コンテキストのメッセージ。

- **メンテナンスのターン**: ターンの最初に足された user メッセージの `source.kind` が `bot-main`（`host/mains/turns.ts` の記憶の書き出し）なら、そのターンの返信・ファイル・結果は出さない。
- **`stay_silent`**: ターン中の `stay_silent` の呼び出しの結果が成功（`isError` でない）になった後の返信とファイルは出さない（チャネルで withheld されるもの）。呼び出しと同じメッセージの text はチャネルにも出ているので出す。
- **notice のターン**: その返信は出す（チャネルと同じ）。notice 自体は第 2 版で小さな行として出す（§7）。
- **実行中のターン**（`running`）: チャネルが見るターン（最初のメッセージでメンテナンスでないと分かったもの）が走っている間。ターン番号、始まった時刻（`turn/start` の `time`）、`stay_silent` が成功したか（`silent`）を持つ（§8）。
- 過去の Main は、新しい Main に替わった時刻（`retiredMain.endedAt`）より後のイベントを読まない（復元して書いたものは Main の会話ではない）。

## 3. コントラクト（`shared/main-view.ts`、Remote `botMainView`）

```ts
interface BotMainViewApi {
  watch(botId, cursor?, signal?): AsyncIterable<MainTimelineFrame>
  page(botId, before: MainTimelineCursor, signal?): Promise<MainTimelinePage>
  image(botId, sessionId, attachmentId, signal?): Promise<MainTimelineImageData>
}
type MainTimelineFrame =
  | {
      kind: "start"
      mainSessionId
      items
      earlier?: MainTimelineCursor
      running?: MainRunningTurn
      pending
    }
  | {
      kind: "resume"
      mainSessionId
      items
      updated
      running?: MainRunningTurn
      pending
    }
  | { kind: "next"; mainSessionId; items; updated; running?: MainRunningTurn; pending }
```

- 項目（`MainTimelineItem`）は `{ id, sessionId, seq, at }` と種類ごとの中身。`sessionId` と `seq` が、ボットの Main の並び（古い順、`BotRegistry.mainsOf`）の中での位置。
- `watch` は、カーソルが無いとき、またはカーソルの `sessionId` がボットの Main の並びに無いとき、最初のフレームに `start` を送る。`start` は新しい方から最大 `MAIN_TIMELINE_PAGE`（40）件。今の Main に足りなければ過去の Main からも埋める。未読があるときは、最初の未読の項目とその前の 5 件を含むところまで広げる（最大 `MAIN_TIMELINE_UNREAD_PAGE`（200）件。最初の未読がその範囲より前なら、新しい方から 200 件だけを送る）。最初の未読は Host の既読の記録から取る（docs/specs/bot-unread.md §3）。
- カーソルがボットの Main の並びで位置を特定できるとき、最初のフレームは `resume`。`items` はカーソルの位置より後に足された項目だけで、Main をまたいで続く。`updated` はカーソルまでにクライアントが持っている項目の中身が変わりうるもの（承認、答えた人、届かなかったチャネルのある返信と、届かなかったチャネルが変わった返信）で、クライアントは持っていれば置き換え、持っていなければ捨てる。`earlier` は送らない（クライアントが読んでいた古いページとカーソルを残す）。`running` と `pending` は `start` と同じくその時点の全体。
- 以後の `next` の `items` はそのストリームで送った後に足された項目だけ。`updated` は送った後に中身が変わった項目（同じ `id`。承認の状態、届かなかったチャネル）で、クライアントは持っていれば置き換え、持っていなければ捨てる。`running` と `pending` は毎回その時点の全体。ローテーションで Main が替わると、同じストリームが新しい Main の項目を続けて送る（区切りは無い）。
- `page` はカーソルより前の項目を最大 40 件、Main をまたいで返す。`earlier` が無ければ一番古いところまで読んだ。カーソルがボットの Main でなければ断る。
- `image` はボットの Main の人のメッセージにある画像（`pending` のものも）だけを、DSH の `attachments.readImage` で読んで base64 で返す。
- ライブの Main は `watch` されている間だけ Host のメモリに項目を持つ（`host/main-view/panel.ts`）。読み始めにセッションログ（`sessionQuery`、設計ルール 55 のとおり `index.ts` で配線）を読み、
  その間に届いた `session/event` は溜めておき、ログの続き（`seq` がより大きいもの）だけを足す。過去の Main の項目は数件までキャッシュする（ログは変わらない）。

## 4. Client

- `client/main-view/state.ts`: ストアの純粋な遷移（`applyFrame`、`pageLoaded` など）。`start` は持っている項目のうち、新しい `items` の先頭より古い項目（同じ `sessionId` なら `seq` が小さいもの、別の Main なら前のもの）を id で重複を除いて残し、読んでいた古いページと `earlier` も残す。`resume` は古い項目を置き換えず、`updated` を id で当てて `items` を足す。`streamLost` は `running` を消さずに `reconnecting` にし、再接続のフレームを受けたら `reconnects` を増やす。`pageFailed` はカーソルだけを持ち、内部の例外文を持たない。
- `client/main-view/model.ts`: ボットごとのモデル（`followStream` で再接続、古い方のページ読み）。再接続のたびに、手元の最後の項目の位置（`resumeCursor`）を `watch` に渡す。`createFeedHub` で購読がある間だけ。再接続のフレームを受けたときに、読み込みに失敗していた古いページが残っていれば自動で読み直す。
- `client/main-view/rows.ts`: 表示の純粋関数。日付が変わるところに日付の行、同じ人（またはボット）の 5 分以内の連続を 1 グループにする。
- `client/main-view/MainTimeline.tsx`: 描画。スクロールは `conversation.content` のスクロール本体（`[data-conversation-scroll]`）。上端近くで古いページを読み、読み足した分だけスクロール位置を保つ。最初のフレームを待つ間は「会話を読み込んでいます…」の文の代わりに吹き出しの形の骨組み（`data-dshb-main-view-skeleton`）を出す。`start` や `resume` で項目が入れ替わっても、スクロール位置は見えていた項目の位置を基準に戻す（その項目が無ければ高さの差で補う）。内容が縮んだときは上端の自動の追加読み込みを繰り返さない。読み込みの失敗は内部の英語を出さず、短い文と「再試行」にする。ツールの失敗が同じツールで続いたら「失敗 ×n」にまとめる。展開した作業の中の行は Tab では最初の 1 つだけを通り、上下の矢印で移る。表が横に続くときは右端をぼかす。「最下部へ戻る」ボタンと本文が重ならないよう、会話のカラムの右にボタンの分の余白を取る。`pointer: coarse` のときはツールの行、コピー、最下部へ戻る、画像などの押せる範囲を 44px 以上にする。
- `client/main-view/tail.ts`（純粋）と `use-timeline-scroll.ts`: 末尾への追従。末尾から 96px 以内にいる間は追従し、項目が増えたとき、また内容の高さが変わったとき（`ResizeObserver`。提示された画像は読み込み後に広がる）は末尾に合わせ直す。未読の件数と位置は `BotReadingView` から読み、ここでは数えない（docs/specs/bot-unread.md §4）。
  追従をやめるのは、利用者が末尾から離れる向きに（上へ）スクロールしたときだけ。画像の読み込みなどで内容が伸びて末尾から遠く見えるだけでは、やめない（スクロールの前の位置より上に動いていなければ追従を続ける）。`ResizeObserver` は内容だけでなく、スクロール枠の直下の子（DSH の `[data-composer-seat]`、つまり入力欄や質問のドック）も見張り、高さが変わったら（追従中なら）末尾に合わせ直す。
  タブが非表示の間（`document.hidden`）に項目が増えたときは、追従をやめ、末尾に合わせ直さない。タブが見えていれば、フォーカスが無くても追従する。初回読み込みでは、タイムラインと `BotReadingView` の両方が届く（`ready` か `failed`）まで骨組みを出し、未読の先頭に合わせるか末尾に合わせるかを一度に決める。未読の先頭には「新しいメッセージ」の区切り行（`UnreadLine.tsx`、`data-dshb-main-view-unread`）を出し、`rows.ts` の `timelineRows` はその位置で同じ話者のグループを分ける（日付の行が変わるときは日付の行の後、最初の未読が読み込んでいなければ一番古い項目の前）。線は既読になっても閉じるまで残し、見ていない間の新着でその先頭に移り、自分のメッセージで消える。画像が後から読み込まれて線より上の高さが変わっても、利用者がスクロールするまで線の位置を保つ。
  Web UI から送った自分のメッセージ（`author.kind === "web"` の `person`）が新しく届いたときは、位置にかかわらず末尾へ移って追従を再開する。
- 追従していないときは「最下部へ戻る」ボタン（DSH の Chat の `chat.toBottom` と同じ 34px の丸いボタン。作曲欄の上に貼り付く）を出し、このボットの未読の件数を添える。押すと末尾へ移って追従を再開し、焦点は会話のログに戻る。ボタンは会話のカラムの右の余白に置き、本文やコードのコピーに重ねない。
- `client/reading/`: 既読と未読のクライアント側。`store.ts` は Remote `botReading` の `watch` を `followStream` で追い、接続が切れても最後のスナップショットを保ち、マウントできなければ `failed` にする。`state.ts` はボットごとの `BotReadingView`、`seen.ts` は項目の下端と入力欄に隠れない下端から最後に見えた項目、`ack.ts` と `ack-loop.ts` は 400ms の確認、手動の保留、同じ revision で同じか古い位置を送らないこと、`line.ts` は「新しいメッセージ」の線、`initial.ts` は最初のスクロール位置、`counts.ts` は表示する件数（見ていて末尾に追従しているボットは 0、100 以上は `99+`）とタイトルの合計、`title.ts` はタブのタイトルの接頭辞、`side.ts` は Main 以外のセッションの未読、`attention.ts` はタブの表示とフォーカス、`use-reading-ack.ts` と `use-reading-line.ts` はタイムラインとの配線。
- 画像は画面に入ったときだけ読み、読み込みに失敗したら接続が戻ったときと画像を押したときに読み直す。いまの DSH には画像を縮小して読む API が無いので、一覧も元の大きさの画像を読む（サムネイル用の API が DSH にできたら、そちらを使う）。
- `client/main-view/days.ts`（純粋）と `use-day-clock.ts`: 日付の行の「今日」「昨日」。次のローカル 0 時に `setTimeout` で描き直す。
- `client/main-view/linkify.ts`（純粋）: 人のメッセージの `http` / `https` の URL だけをリンクにする（ASCII の URL 文字まで。末尾の句読点と対応しない閉じ括弧は含めない）。React の要素で組み、HTML としては読まない。リンクは `target="_blank" rel="noopener noreferrer"`。
- コピー（`CopyAction.tsx`、`CodeBlockView.tsx`）: ボットの返信、人のメッセージ、コードブロックにコピーのボタン。返信と人のメッセージのボタンは、ホバーまたは焦点が中にあるときに現れる（ホバーできない端末では常に出す）。コピーできたら 1.6 秒だけチェックと「コピーしました」にする。`navigator.clipboard` が書き込めないとき（http で開いたページなど）はボタンを出さない。
- キーボード: 会話のログ（`role="log"`）は Tab で焦点を取れ、矢印キーや PageUp / PageDown でスクロールできる。コードブロックも Tab で焦点を取れ、横にスクロールできる。ボタン（画像、ファイル、コピー、最下部へ）は Tab で届く。
- コードブロックは DSH の Chat と同じトークン（`--dsw-alias-markdown-code-block`、バナーは `--dsw-alias-markdown-code-block-banner`、角丸 `--dsw-radius-lg`、フォント `--dsw-font-markdown-code-block`）で、言語名とコピーのバナーを付ける。色分け（シンタックスハイライト）は無い。DSH のものは `@deepseek-ai/dsh-client-ui-primitives` の `FenceCodeBlock` で、`client/` から `@deepseek-ai/dsh-client-ui-*` は読めない（設計ルール 30）。
- Markdown の表: `.dshb-mv-markdown` の `overflow-wrap: anywhere` を表の中では打ち消し、表は内容の幅（`width: max-content`）、セルは最小 100px・最大 `min(30vw, 320px)` にする。入りきらない表は表だけが横にスクロールする（`.dshb-md-table` の `overflow-x: auto`）。
  右に続きがあるときは `.dshb-md-table[data-overflow-right]` の右端をぼかして、横にスクロールできることを見た目で示す。
  手での確かめ方: 4 列以上の表（日本語の狭い列を含む）を返信させ、幅 360px（スマホ）に狭めて、列が 1 文字ずつ縦に折れず、表だけが横にスクロールすることを見る。CSS の規則は `test/main-view-polish.test.ts` が見る。
- **セッションログ**: メニューバーの項目「セッションログ」（Main のときだけ。`ShellMenuEntry.shown`）でパネル（`SidePanel` の `session-log`）を開く。
  パネルは本体の要素を `client/seats.ts` の `ElementSeats` に出し、`views` 位置の `MainConversationView` が DSH の `conversation.session`（Chat）を React portal でそこに描く。
  Factory の中で描くので DSH の Chat はそのままの文脈で動き、スクロールの持ち主（`[data-conversation-scroll]`）が無いのでパネルの中で自分でスクロールする。
- ローテーションで Main が替わったとき、表示していたのが前の Main なら新しい Main を開く（`wiring/main-view.ts`）。

## 5. 見た目

ui-design.md の「Bot session (chat)」。人のメッセージは右寄せの吹き出し（DSH のユーザーメッセージと同じ `--dsw-specific-bubble`、radius-xl、10px 16px）、
その上に 12px の一行（名前、オーナー・ボットの Tag、経路「Discord · DM」/「Web UI」、時刻）。ボットの返信は左にアバター 28px、名前と時刻、Markdown 本文。
画像は 1 枚なら長辺 240px、複数は 96px 四方。ファイルは DSH のファイルカードに近いチップ（ワークスペースのファイルは Files パネルで開く）。
ターンの失敗・停止はアバターの列に揃えた小さな一行。停止は `by` が `user` なら「停止しました」、`system` なら「応答が中断されました」（Discord・Matrix と同じ）。失敗は `code` から作った利用者向けの文（分からない `code` は「応答に失敗しました」、`TOOL_REGISTRY_UNAVAILABLE` は「DSH の再起動で作業が中断しました」）で、内部の理由は「詳細」を押すと開く。最新のターンが失敗・中断で終わっていて、その後に新しい発言や実行中のターンが無いときは「続きを頼む」ボタンを出し、押すと「続きをお願いします」を Main に送る。時刻はホバーで日付付きの時刻（`dateTime`）が title に出る。入力中はアバターと 3 つの点。一番古いところまで読むと、先頭にボットのアバター 48px と名前。

## 6. 制約

- 「入力中」（進み具合の行）は、ターンの最初のメッセージが足されてから出る（メンテナンスかどうかが分かってから）。DSH の `turn/start` から数百ミリ秒遅れる。経過時間は `turn/start` から数える。
- 画像はページの間ブラウザに URL として残る（attachment は内容で決まる id なので一度だけ読む）。

## 7. 第 2 版で足す項目（`host/main-view/timeline.ts` と `panel.ts`）

契約は `shared/main-view.ts`。ログから作れるものは `foldEvent` で作る（保存されたログもライブも同じ関数）。ログに無いもの（承認の状態、答えた人、届かなかったチャネル）は Host の記録から `panel.ts` が足し、変わったら `updated` で送り直す。
メンテナンスのターンと `stay_silent` の後に出さない規則（§2）は、ボットの側の項目（`question`、`approval`、`activity`）にも同じく当てはめる。人の側の項目（`answer`、`pending`）と `notice` は、`person` と同じく常に出す。

| 項目                    | 元になるもの                                                                 | 規則                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| notice `notice`         | `user/message`（`surfaceOp: "append"`）で `source.form === "notice"`         | `source.kind` が `bot-schedule` → `schedule`、`bot-connector` → `connector`、`bot-connector-event` → `connector-event`、`bot-heartbeat` → `heartbeat`、`bot-session` → `session`、`bot-space` → `space`、`bot-peer` / `bot-peer-status` / `bot-peer-session` → `peer`、`bot-file` → `file`、`bot-notes` → `notes`、`bot-skills` → `skills`。本文の代わりに、Host が作る構造化した `source.detail`（`MainNoticeDetail`。スケジュールの名前と段階、コネクターの名前、セッションの名前など）。client が `detail` から日本語・英語の文を組む。`source.summary`（DSH 向けの英語）は出さず、解析もしない。`detail` が無い・形が合わない notice は種類名だけを出す。`bot`（最初のあいさつ）と `bot-main`（メンテナンス）は出さない。表に無い kind は出さない（足すときはこの表と `MAIN_NOTICE_KINDS` を一緒に直す） |
| ボットの質問 `question` | `tool/call` で `name === "ask_user_question"`                                | 引数の `questions`（`id`、`header`、`question`、`options[].label/description`、`multi_select`）。`id` は `<sessionId>#question-<callId>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 質問の答え `answer`     | 同じ `callId` の `tool/result`                                               | 成功なら結果の JSON の `answers`（`id`、`selected`、`custom`）を `answered`。エラーなら `unanswered`（結果の文）。答えた人 `author` は Host の記録（§9）から足す。記録が無ければ `author` を持たない（「誰が答えたかは分からない」として描く）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 承認 `approval`         | コネクターのツールの `tool/result` の `meta.actionId`（broker が載せる、§9） | 位置はその `tool/result`。中身はコネクターの台帳（`ledger`）の `ConnectorActionView`。台帳が変わったら `updated` で送り直す。台帳に無くなった action の項目は、最後に送った中身のまま                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ターンの作業 `activity` | `turn/start`〜`turn/end` の `tool/call` の数                                 | チャネルが見るターンでツールを 1 回以上呼んだとき、`turn/end` で 1 つ出す（`turn`、`startedAt`、`endedAt`、`waitingMs`、`toolCalls`）。`waitingMs` は `ask_user_question` の呼び出しから答えが付くまでの時間（同時に開いていた質問は重なりを除いた合計）。`stay_silent` の呼び出しも数える。中断されたターンでも出し、保留していた返信は出さない                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 返信の `undelivered`    | Host の配信の記録（docs/specs/bot-reply-routing.md §4）                      | 返信を届けられなかったチャネル（表示名、理由、時刻）。届いたものは出さない。記録が増えたら `updated` で返信を送り直す                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### 項目の `id` と中身の作り方

- `id` は、`question` が `<sessionId>#question-<callId>`、`answer` が `<sessionId>#answer-<callId>`、`approval` が `<sessionId>#approval-<callId>`、`activity` が `<sessionId>#activity-<turn>`、`notice` はメッセージの `id`。
- `foldEvent` はログだけで作れるものを作る。`approval` の中身（`ConnectorActionView`）はログに無いので、fold は `actionId` だけを持ち（`FoldedItem`）、`panel.ts` が台帳から中身を足す。台帳に無い action の項目は送らない。
- `approval` は一度送ったら、台帳が action を忘れても最後に送った中身のまま（`updated` を送らない）。
- `notice` は `source.detail` が無くても出す（種類名だけの行になる）。形が `MainNoticeDetail` に合わない `detail` は捨てる。
- `pending` の並びは `next-step`（steer）の後ろに `next-turn`（queue）。

### まだ読まれていないメッセージ `pending`

- `agent/inbox/spliced` を畳む（DSH の `steering-history.ts` と同じく、`target` ごとの配列に `start`・`removedCount`・`inserted` の splice を当てる）。`target` が `next-step` なら `mode: "steer"`、`next-turn` なら `"queue"`。
- `source.kind === "user"` のものだけを `MainPendingMessage` にする（作者・本文・画像・ファイルの作り方は `person` と同じ）。notice は出さない。
- 同じ `id` の `user/message` が足されたら（読まれた）、または splice で取り除かれたら消える。ボットの停止で `next-step` から `next-turn` に移ったものは、移った先の `mode` になる。
- `user/message` と inbox の `source.rpcId`（Web UI が作った requestId）を、`person` と `pending` の `requestId` に入れる。Web UI は送信の確認に使い、タイムラインに同じ `requestId` が現れたら届いたと判断する。
- `running` が無い（Main が止まっている）のに `pending` が残っているときは、まだ読まれていない。表示は「まだ読まれていません。次にメッセージを送ると読みます。」とし、「今すぐ読ませる」（inbox から取り出して steer し、新しいターンを始めて読む）と「取り消す」（inbox から取り除く）を出す。`running` があるときは従来どおり「次のステップで読みます」「このターンの後で読みます」と出す。
- `pending` はフレームごとに全体を送る。`image` は `pending` の画像も読める。
- Main では DSH の QueueDock（`conversation.input.dock` の DSH の項目）を出さない。`pending` が同じものを出すため。dock のほかの項目（ゴールなど）は残す（docs/specs/bot-main-composer.md §1）。
- 接続の状態表示はシェルがヘッダの下に 1 か所にまとめて出す。Main のタイムラインの末尾には「再接続しています…」の行を出さない。

## 8. 実行中のターン（進み具合とストリーミング）

- Host は `running`（`sessionId`、`turn`、`startedAt`、`silent`）だけを送る。ターンの中身と書いている途中の文は、クライアントが DSH の `useChat`（`conversation.content` Factory の `views` 位置に渡るセッション標準キット）から、今開いている Main のものを読む。Remote では送らない。
- **進み具合の行**（今の 3 つの点の置き換え）: アバター、ツールの大まかな種類の文（「Web を検索しています」など）、経過時間（1 秒ごと。DSH の `formatRunDuration` と同じく 60 秒から分、60 分から時。接続が切れている間は止める）。接続が切れている間も行は残し、文を「接続を待っています」に変える。再接続したら Host が送る `running` に合わせ、無ければ行を消す。ツールの種類は、`useChat` の走っているツール呼び出し（無ければそのターンの最後のもの。`run_code` は走っている `subCalls`）から決める。
  - 種類は DSH の `classifyTool`（`dsh-client-ui-tool` の `tool-call-model.ts`。`search`、`read`、`bash`、`write`、`edit`、`code`、`others`）を写し（`client/upstream.ts` で sha256 を追う）、bot-core の種類を足す: コネクターのツール（`<connectorId>_<tool>`、カタログの名前で「〇〇を使っています」）、`web_search` / `web_fetch`（Web）、`session_*`（セッション）、`note_*`（ノート）、`schedule*`（スケジュール）、`ask_user_question`（質問を待っています）。どれにも当たらなければ「作業しています」。文は bot-core の i18n に持つ（DSH の表題は名詞なので使わない）。
  - ツールを呼んでいない間は「考えています」、返信を書いている間は「書いています」。
- **展開**: 進み具合の行は押すと開き、そのターンの中身（reasoning、ツール呼び出しとその引数・結果、途中の text）を DSH の Chat と同じ並びと見た目で描く。DSH の部品は使えない（スロットの宣言の規則と export の範囲。調査は lead の記録）ので、マークアップと寸法を `dsh-client-ui-chat` と `dsh-client-ui-tool` から写し、写した元は `client/upstream.ts` に登録する。データは `useChat` の `locations.getTurn(turn)` と `nodes`。
- **ターンの作業 `activity`**: ターンが終わると進み具合の行は消え、ボットのグループの末尾に小さな一行「ツール 5 回 · 1 分 12 秒」が残る（質問の回答を待った時間 `waitingMs` は除く）。これも押すと同じ形で開く。`useChat` にそのターンのノードが無いとき（過去の Main、まだ読んでいない古いターン）は開けない（ボタンにしない）。
- **ストリーミング**: `useChat` から読む `running.turn` の `assistant-step` のうち、`status` が `running` のものについて、`running.silent` が false の間だけ、text のブロックをボットの返信の形（Markdown）で末尾に出す。同じメッセージの `reply` 項目が届いたら置き換わる。メンテナンスのターンでは `running` が無いので出ない。`stay_silent` の成功の後のメッセージは `silent` が true なので出ない（チャネルと同じ）。

## 9. Host の記録（ログに無いもの）

- **答えた人**: 質問に答えが付いたとき（`InteractionBoard` の `BotAnswerOrigin`）、ボットごとに `{ sessionId, callId, via, channelId?, at }` を bot-core の storage に残す（`host/interactions/answered.ts`、domain `dsh_bot_answers` の `answers` 表。ボットごとに最後の 200 件、同じ質問の答えは 1 件）。
- **質問の `callId`**: DSH の `user-questions/request` は、時間制限つきの質問でしか `callId` を渡さない。Host はセッションのイベント（`tool/call` の `ask_user_question`、`tool/result`、`turn/end`）から開いている質問の呼び出しを覚え（`host/interactions/calls.ts`）、`arguments.questions[].id` の並びが、board に渡った質問の `id` の並びと同じ呼び出しを 1 つだけ選ぶ。2 つ以上あるとき、引数が読めないとき、`turn/end` の後は選ばない（記録しない）。
- **`answer` の `author`**: `MainAnswerAuthor`（`shared/main-view.ts`）。`via` が `web` か `main` なら `{ kind: "web" }`、`channel` なら `{ kind: "channel", channel: チャネルの表示名 }`。答えた人そのものは経路から分からないので持たない。
- **承認の位置**: コネクターの broker は、承認を待つことになった呼び出しの結果に `actionId` を載せる。コネクターのツールの出力の値（`plugins/connectors.ts` の `OUTPUT_SCHEMA`）に `actionId` があり、その `ToolOutput` が `presentationMeta` を宣言する（DSH が `tool/result` の `meta.actionId` としてログに残す。action を持たない結果の `meta` は `{}`）。
- **届かなかった返信**: Host の配信の記録（docs/specs/bot-reply-routing.md §4）から、`reply` の `undelivered` を足す。記録は返信の `id` が同じものだけを引き（提示したファイルの記録は返信に結び付かないので出さない）、チャネルの表示名は `answer` の `author` と同じくカタログから引き、無ければ id を使う。記録が増えたら `updated` で返信を送り直す。

## 10. Client（第 2 版）

| 項目          | 描き方                                                                                                                                                                                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notice`      | 日付の行に近い、中央寄せの小さな一行（種類のアイコンと「スケジュール · 朝の報告」のような種類名と `detail` から組んだ文、時刻。狭い画面では「最下部へ戻る」ボタンと重ならないよう左右に余白を取る）。グループを切る                                                                                                                          |
| `question`    | 答えるまでは「下で回答してください」の 1 行。答えた後はボットのグループの中のカード（DSH の QuestionComposer の見た目に合わせる）: 見出し、質問、選択肢（選べない表示）。答える操作は今どおり Interaction composer                                                                                                                           |
| `answer`      | 人の吹き出し（右寄せ）。作者の行は `author`（無ければ名前を出さず「答え」）。本文は質問ごとに「見出し: 選んだもの、自由記述」。`unanswered` はアバターの列に揃えた小さな一行                                                                                                                                                                 |
| `approval`    | ボットのグループの中のカード: コネクター名、表題（preview）、状態のピル。`pending` の間は Actions パネルと同じ「拒否」「許可」（同じ決定の API）。決まったら誰がどこで決めたか                                                                                                                                                               |
| `activity`    | §8。作業時間は `endedAt - startedAt - waitingMs`（質問の回答を待った時間を除く）                                                                                                                                                                                                                                                             |
| `undelivered` | その返信の下に、赤の小さな一行「Discord に届きませんでした」（理由はツールチップと、押すと開く詳細）。複数なら並べる                                                                                                                                                                                                                         |
| `pending`     | 末尾（進み具合の行より下）に、人の吹き出しを淡くしたもの（不透明度を下げ、破線の縁）。作者の行に「次のステップで読みます」（steer）/「このターンの後で読みます」（queue）。Main が止まっているときは「まだ読まれていません。次にメッセージを送ると読みます。」とし、「今すぐ読ませる」「取り消す」を出す。読まれたら普通の `person` に替わる |

- 自分が Web UI から送った `pending`（`author.kind === "web"`）が新しく出たときも、末尾へ移る（§4 の追従と同じ）。
- `answer` の作者の行は、`author` が `web` なら「あなた · Web UI」、`channel` ならチャネル名だけ（チャネルの答えには id か名前しか無いため）。
- 文言は i18n（en と ja）。

## 11. 第 2 版の制約

- 書いている途中の文と展開の中身は、今開いている Main のものだけ（`useChat` は開いているセッションのもの）。過去の Main では `activity` を開けない。
- 途中の文はログに残らないので、ページを開き直すと、そのターンの途中からしか出ない。
- 答えた人の記録より前の答えは、作者無しで出る。

## 12. 第 2 版の client の実装メモ

- **データの入口**: `conversation.content` の `views` 位置の `MainConversationView` の props に `useChat` が入る。型は `client/dsh/chat.ts` に最小の形で宣言した（`nodes.turnDataSource(turn, kind)`）。以前は途中の文と走っているツールを `legacy.partial` と `legacy.runningCalls` から読んでいたが、DSH 0.4.0-alpha.1 で `legacy` が無くなったので、どちらも `turnDataSource` から読む（0.3.0-rc.1 からある）。展開の中身は `locations.getTurn` と `nodes.get` ではなく、`turnDataSource` の `assistant-step` と `tool-call`（ターンごとに購読でき、セレクタが新しい配列を返して再描画が止まらなくなる心配が無い）から `main-view/process.ts` が作る。
- **ターンと Main の対応**: ターン番号は Main をまたいで重なるので、`running.sessionId` / `activity.sessionId` が開いている Main と同じときだけ `useChat` のデータを使う。違うときは進み具合の行は「考えています」で、開けない。
- **進み具合の文**（`main-view/live-turn.ts`）: 書いている途中の最後のブロックが text なら「書いています」、reasoning なら「考えています」、tool-call ならそのツール。途中の文が無ければ、走っているツール（`run_code` は走っている subCalls の中）、無ければそのターンの最後のツール、それも無ければ「考えています」。
- **ツールの種類**（`main-view/tool-kind.ts`）: bot-core の種類（質問、Web、セッション、ノート、スケジュール）→ コネクター（`<connectorId>_` の前置き。一番長い id）→ DSH の `classifyTool` の写し、の順。コネクターの名前は `connectors` のフィード（Connectors パネルと同じ）から取る。
- **展開の見た目**: DSH の `DisclosureRow`（`dsh-client-ui-primitives`）はソースが無いので、24px の行、2px の点、secondary の文字の段、IN / OUT のカードを `ToolRow.module.css` から写して `<details>` で組んだ。ツール行の表題はツールの名前、要約は引数の一行。ツール専用のカード（差分、端末、読み取りなど）は写さず、すべて IN / OUT のカードで出す。
- **進み具合の時計**: `useNow` で 1 秒ごと。`reconnecting` の間は止め、行は残して文を「接続を待っています」に変える。再接続のフレームで `running` が来なければ行は消し、来ればその `running` に合わせる。経過時間は最低 1 秒。
- **承認**: `MainViewClient.decide` が `botConnectorActions.decide` を呼ぶ（`approvals/actions-model.ts` の `decideThrough`。Actions パネルと同じ）。押したときの忙しい・失敗の状態は `approvals/use-decision.ts` を Actions パネルのカードと共有する。
- **pending と追従**: `tail.ts` の末尾の印は項目と pending を合わせた `TailEntry` で、自分（Web）の pending が出たときも末尾へ移る。
- **QueueDock**: `wiring/queue-dock.ts` が `conversation.input.dock` に、DSH の QueueDock と同じ id `queue` の空の項目を `BOT_SESSION_PRIORITY` で登録する（現在の Main を開いている間だけ。ゴールなどほかの項目は残る）。list の項目は id ごとに先の優先度のものが勝つ（DSH の slot の説明）。登録を断られたときは設定の画面に出る（`registration.refused.queueDock`）。実際の DSH での確認はまだ。
- **ストリーミング**: `rows.ts` の `timelineRows` が、書いている途中の文を末尾のボットのグループ（5 分以内なら同じグループ）の最後の返信として足す。
- **前に載せていた仕様から変えたところ**: 展開のデータを `locations.getTurn` / `nodes.get` から `nodes.turnDataSource` に変えた（上のとおり）。
