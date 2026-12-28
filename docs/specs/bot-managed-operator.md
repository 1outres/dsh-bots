# ボットの managed sessions を人間と同じ操作で動かす 仕様

状態: 案（`feat/managed-operator`）。`docs/specs/bot-managed-sessions.md`（以下「元の仕様」）の上に足す。元の仕様の決定事項のうち、この仕様で変えるものは §11 にまとめる。

## 1. 目的

- Main が管理中のセッション（target `bot` と `workspace` の両方）を、Web UI を使う人間と同じ操作で動かせるようにする。
- Main は DSH の **Peer** として振る舞う。Web UI のブラウザと同じ Remote メソッド（`session/prompt` など）を、ボットの principal を持つ Peer から呼ぶ。
  bot-core が DSH の Agent を直接触って操作を真似ることはしない（Web UI と意味がずれないように）。
- 変えないもの（オーナーが決めたこと）:
  - モデル: 元の仕様 §6・§10.5 のまま（`session_start` のときだけ、delegates か許可のモデル）。
  - 権限・プリセット: オーナーだけが変える（元の仕様 §10.1）。
  - 承認（approval）: オーナーが答える（元の仕様 §10.6）。
  - 管理していないセッションは読まない・操作しない（元の仕様 §4）。
- 範囲に入れないもの: plan mode の切り替え。

## 2. ボットの principal と Peer（`host/operator/`）

### 2.1 principal

```ts
declare module "@deepseek-ai/dsh-typert-protocol" {
  interface PrincipalMap {
    "dsh-bot": BotPrincipal
  }
}

interface BotPrincipal {
  readonly kind: "dsh-bot"
  readonly botId: string
  /** main: Main 自身の仕事。peer: ほかのボットから来た仕事を中継している。 */
  readonly via: "main" | "peer"
}
```

- principal は Session のログに残る（DSH の `user-rpc` source の `principal`）。秘密は持たない。
- `via` は Peer を作るときに決まり、あとから変わらない。ボット 1 つにつき Peer を 2 つ（`main` と `peer`）持つ。
- 中継した peer のメッセージ ID（今の `bot-peer-relay` の `peerMessages`）は principal に入れられない（Peer ごとに固定のため）。
  送るときに bot-core が決める requestId をキーにして、`dsh_bot_managed_sessions` の新しいテーブル `relays` に保存する（§10）。

### 2.2 Peer

- `ctx.connection.createPeer({ principal, interactions: "none" })` で作る。bot-core の Context と一緒に消え、ボットを削除したときにも消す。
- 呼び出しは `typertGateway.invoke({ namespace, method, args, peer, signal })`。DSH の Gateway が、owner 以外の Peer の呼び出しを `remoteAccess.decide()` で確かめる。

### 2.3 アクセスの方針（`remoteAccess.registerPolicy("dsh-bot", …)`）

- bindings は、そのボットが**今管理しているセッション**と、その subagent の子孫だけ。resource は `{ kind: "session", id }`。
- 許す action は §4〜§7 で使うものだけ（allow-list）。モデル・権限・プリセット・承認に関わる action は入れない。
- 管理が終わると bindings から消える（`remoteAccess.invalidate()`）。Gateway が呼び出しのたびに読み直すので、終わったあとの呼び出しは DSH が拒否する。
- bot-core のツール層でも同じ確かめ（元の仕様 §4 の `require`）を続ける。Gateway の方針は二重の守りで、ツール層の代わりではない。

## 3. 発言者の分類（`host/turns/parties.ts`）

`inputPartyOf` に `dsh-bot` の principal を足す。

| 入力                                       | 区分                                     |
| ------------------------------------------ | ---------------------------------------- |
| `user`、principal なし                     | 今のまま（ヘッダで `owner` / `other`）   |
| `user`、principal `dsh-bot`、`via: "main"` | `system`（今の `bot-main-relay` と同じ） |
| `user`、principal `dsh-bot`、`via: "peer"` | `peer`（今の `bot-peer-relay` と同じ）   |
| `user`、ほかの principal                   | `other`                                  |

- `peerMessagesOf` は `relays` テーブルを requestId で引く。
- 発言の読み取り（`host/managed/transcript.ts`、`spokenMessageOf`）: principal `dsh-bot` の発言は話者 `main`、principal なしの `user` は `owner`。

## 4. メッセージを送る

### 4.1 `session_send` と `session_start` の instruction

- `session/prompt` を呼ぶ。`requestId` は bot-core が作る。`mode` は `queue` / `steer`（Web UI と同じ意味。steer は DSH の `agent.steer`）。
- `clientTimeZone` はボットのタイムゾーン。
- 本文はそのまま送る。先頭の行（`Your Main session sent a message:`、`Bot "<name>", which your owner lets manage this session, sent a message:`）は付けない。
- 子のプロンプトの文面（元の仕様 §9 の delegated セクションと `bot:management` コンテキスト）から「先頭の行で分かる」という説明を除く。
  モデルには、Main の発言とオーナーの発言の区別が見えなくなる（区別は principal で bot-core が持つ）。§14 で決めた。

### 4.2 添付（`attachments`）

- `session_send` と `session_start` に `attachments?: { path: string }[]` を足す。`path` はボットの環境（VM）のワークスペースのファイル。
- bot-core が環境の fs で読み、種類で分ける:
  - 画像（DSH の画像の上限と種類に入るもの）: `fileUploads.uploadImageStream` で staged receipt にする。
  - それ以外: `fileUploads.uploadStream` で staged receipt にする。
  - どちらも prompt の content に `{ type: "file", receiptId }` として入れる。受け付けの検査（大きさ、画像の数、モデルが画像を読めるか）は DSH の `prompt` がする。Web UI で添付したときと同じ。
- 大きさの上限はチャネルの受信と同じ考え方で、超えたら送らずにツールのエラーにする（一部だけ送らない）。
- オーナーが Web UI で Main に添付したものは、今は Main のプロンプトに入るだけで、ボットの環境にファイルが無い。§14 のとおり inbox に保存する。
- **受信した画像も保存する**: 今、チャネルから届いた画像は Main のプロンプトの画像として入るだけで、ファイルとしては残らない。ファイルと同じ inbox のフォルダにも保存し、
  「Attached files, saved in your workspace:」の一覧に出す。Main がその画像を子に渡せるようにするため。

### 4.3 キュー（`session_queue`）

- 引数: `session_id`, `item_id`, `action`（`edit` と `message` / `remove` / `steer`）。`session/updateQueue` を呼ぶ。
- 変えられるのは、このボットの principal で送ったものだけ。オーナーが送ったキューは触らない。
- キューの中身は `session_read` に出す（§5.1）。

### 4.4 続ける（`session_continue`）

- 失敗で止まったターンを、Web UI の「続ける」と同じく空の prompt（`content: []`）で続ける。続けられないとき（DSH が `session/agent-busy` を返す）はその理由をエラーにする。

## 5. 読む

### 5.1 `session_read` の頭の部分

今の「状態・待っている質問」に次を足す。

- **今していること**: 走っているターンの何ステップ目か、結果がまだ無いツールの呼び出し（名前と始まってからの時間）。
- **キュー**: 待っている発言（item ID、queue / steer、誰が送ったか、最初の 1 行）。
- **数字**: モデル、コンテキスト（使っているトークン / 上限、%）、出力の速さ（tok/s）、最初のトークンまでの平均時間、ターン数とステップ数、モデルとツールにかかった時間。
  コンテキストは `tokenMeter.contextPressure`、それ以外は Session の投影 `sessionStats`（tok/s は `decodeTokens / decodeMs`）から作る。値がまだ無いものは出さない。
- **goal**: あれば目的、状態、何周目か（§6.3）。
- **subagent**: 子の一覧（名前、label、モード、走っているか、かかった時間）。

`session_list` の各行にも、状態に加えてコンテキストの % を出す。

### 5.2 発言の一覧

- ツールの呼び出しに結果も付ける。1 件につき名前、引数の短い要約、結果の最初の部分（`OVERVIEW_CHARS`）を出し、残りは今の発言と同じく `message_id` と `offset` で読む。
- 添付を出す: 発言ごとに、画像とファイルの名前と大きさ、添付 ID。
- ほかは元の仕様 §5 のまま（`after`、`limit`、ページ）。

### 5.3 subagent を読む

- `session_read` に `subagent?: string`（子の名前、またはパス `a/b`、または子の Session ID）を足す。その子の発言を同じ形で読む。
- 子を探すのは `sessionQuery` の catalog（DSH の `listChildren` と同じ読み方）。管理中のセッションの子孫だけ。
- 子に送る・止める（Web UI と同じ `subagent/prompt`、`subagent/interruptByUser`）: `session_send` と `session_stop` に同じ `subagent` を足す。続けて話せる（continuable）子にだけ送れる。

### 5.4 受け取る（`session_fetch`）

- 引数: `session_id`, `attachment_id`（`session_read` に出たもの）。
- 対象: その Session のログにある添付（オーナー・Main・子の発言の画像とファイル）と、子が `present` したファイル。**それ以外のパスは受け取れない**（Host のファイルを自由に読む口にしない）。
- 保存しただけのファイル（スクリーンショットやレポート）がほしいときは、子に `present` を頼むよう Main に伝える（`session_start` の instruction の説明、`session_fetch` の説明、system prompt の「Sessions you manage」）。
- ボットの環境の `inbox/sessions/<session_id>/` に書き、そのパスを返す。Main はそのあと自分の `present` でチャネルに送ったり、画像を読んだりできる。
- target `workspace` の `present` のファイルは Host のパスにある。bot-core は DSH の `fs`（Host）で、presented として記録されたパスだけを読む。
- 大きなファイルも受け取れる。全体をメモリに載せず、Host が 4 MiB ずつ読み、ボットの環境の `sh` の標準入力へ背圧を待ちながら書く。上限は `sessions.fetch.maxBytes`（既定 1 GiB、最大 4 GiB）で、チャネルの受信の上限とは別。
- 書き始める前に VM の保存先の空きを `df` で確かめる。足りなければ理由を返し、何も書かない。
- 転送しながら Host で sha256 を計算し、VM 側が `.partial` の一時ファイルについて出した sha256 とバイト数と照合する。一致したときだけ空いている名前へ `mv` する。一致しなければ一時ファイルを消して失敗にし、結果には sha256 を含める。
- 全体の時間ではなく、進まない時間で打ち切る（60 秒 1 バイトも進まなければ止める）。中断・失敗のときは一時ファイルを残さない。

## 6. 操作

### 6.1 アーカイブ

- `session_archive`（`session_id`）: `workspace/archiveSession`（走っている作業も止まる）。**管理は終わらない**: 記録に `archived: true` を付け、`session_list` に「アーカイブ済み」として残す。
- `session_unarchive`（`session_id`）: `workspace/unarchiveSession`。Main が自分でアーカイブしたものだけ。
- `session_release` の `archive` 引数はやめる（アーカイブと管理をやめることを分ける）。
- オーナーがアーカイブしたときは、今と同じく管理が終わり Main に通知する（オーナーが引き取ったとみなす）。
- 実装の注意: DSH の `workspace/session-archived` には誰がアーカイブしたかが無い。Main のアーカイブは bot-core が呼ぶ直前に印を付けて見分ける（`session_stop` の `stopping` と同じ形）。
  また `targetOf` はアーカイブ済みのセッションを拒否するので、`archived: true` の記録は管理中のまま扱うように変える。

### 6.2 fork と rename

- `session_fork`（`session_id`, `at_message?`, `title`）: `session/fork`。`at_message` は `session_read` の発言 ID で、その発言までを写す（省くと最後に終わったターンまで）。
  新しいセッションは同じ target で管理を始める（origin `main`、回答者は元のセッションと同じ）。モデル・権限・プリセットは DSH の fork のまま（元のセッションと同じ）。
- 実装の注意: target `bot` の fork は、bot-core の `agent/created` の listener がフォークとして記録する（元の仕様 §14）。そこで `startedBy: "main"` を書けるように、fork の呼び出し中の Session を覚えておく。
- `session_rename`（`session_id`, `title`）: `session/rename`。

### 6.3 goal（`session_goal`）

- 引数: `session_id`, `action`（`create` / `edit` / `pause` / `resume` / `complete` / `clear`）、`objective?`、`max_rounds?`。DSH の goal の Remote を呼ぶ。
  `create` 以外は `session_read` に出た goal の ID と revision を使う（古い revision は DSH が拒否する）。
- goal が終わった・止まった（`complete` / `blocked`）ときは、ターンの終わりの通知にその旨を足す。
- **案 B に決めた（2026-12-02）**: target `bot` のセッションの子には DSH の goal の道具（`update_goal`）が無く、goal を自分で完了にできない（§19.4）。そこで `create`・`edit`・`resume` はワークスペースのセッションでだけ使える。target `bot` のセッションでは断り、普通に `session_send` で仕事を頼むように書く。
  `pause`・`complete`・`clear` は target `bot` でも使える（fork で写った goal やオーナーが作った goal を止める・終わらせるため）。
- 将来の案（案 A）: ボットのセッションにだけ `update_goal` の `complete` / `blocked` を持つ道具を入れて、target `bot` でも goal を使えるようにする（§19.4）。

### 6.4 コマンド（`session_command`）

- 引数: `session_id`, `line`（`/compact` など）。DSH の `commands/execute` を呼ぶ。
- 使えるのは bot-core が許したコマンドだけ（allow-list）。最初は `compact` だけ。プラグインが足すコマンドは何をするか分からないので、名前を見て足すまでは使えない。

## 7. オーナー以外の入力が入ったターン（元の仕様 §10.8 を変える）

### 7.1 拒否から承認へ

- 元の規則（ターンの入力がすべてオーナー側のときだけ、ワークスペースのセッションを操作できる）は残す。
- ただし、オーナー以外の入力（区分 `other` / `peer`）が入ったターンでは、拒否する代わりに**オーナーの承認**を求める。承認されたら進める。
- bot-core がターンの始まりを見ていない（`UNSEEN_TURN`）ときは、今のまま拒否する。
- target `bot` の操作は今のまま制限しない。

### 7.2 承認のカード

- 既存の `createOwnerApprovals`（`host/interactions/owner-approval.ts`、設定の変更と Spaces と同じもの）を使う。subject は `workspace_session`。
- 出る場所: Main セッションの interaction（Web UI と、チャネルのホーム）。押せるのはオーナーだけ（チャネルがオーナーと照らした人。`bot-discord-home.md` §9）。Main の答え（`via: "main"`）は受け付けない。
- 問い: 「<bot> が Workspace「<名前>」のセッションを操作しようとしています」。
- 詳細: 操作（送る・読む・始める…）、セッションの label と ID、送る文の最初の部分、そしてこのターンに入ったオーナー以外の入力（チャネルと相手の名前、コネクタのイベント、ボット）。
- ボタン: **今回だけ許可** / **このターンは許可** / 拒否。
  「このターンは許可」は新しい答え `allow-turn`（§14）。
  「このターンは許可」は、そのターンの残りのワークスペースの操作を聞かずに許す（ターンが終わると消える。メモリだけ）。読むたびにカードが出ないようにするため。
- 呼び出しは答えを待つ。ターンが止まったら承認を取り下げ、ツールは「答えの前に取り下げられた」で失敗する。拒否なら「オーナーが断った」で失敗する。
- `session_list` は承認を聞かない。オーナー以外の入力が入ったターンでは、ワークスペースの行の代わりに「ワークスペースのセッションの操作には、このターンではオーナーの承認が要る」と 1 行出す。

### 7.3 残るリスク

- ツールが読んだもの（Web のページ、ファイル）による誘導は、元の仕様と同じく規則の外（既知の制限）。
- 承認の詳細はオーナーが判断する材料で、オーナーが中身を見ずに許すことは防げない。

## 8. 通知（元の仕様 §7 に足す）

- 子が `present` したとき: `[session] "<label>" (<id>) — presented <n> files; fetch them with session_fetch.`（ターンの終わりの通知にまとめる。別の notice にはしない）
- goal の終わり（§6.3）も同じくターンの終わりの通知にまとめる。
- 管理が終わったら（`session_release`・アーカイブ・許可の削除など）、そのセッションの、Main がまだ記録していない `[session]` notice は取り下げる。Main はもう `session_read` できないので、古い notice だけが後から届くと迷わせる。

## 9. Web UI

- Main の発言は DSH のチャットで普通のユーザーの吹き出しになる（context の行にならない）。
- 吹き出しに「<bot> から」と出したい。DSH のチャットにユーザーの発言を飾る slot があるかを実装の最初に確かめる。無ければ出さない（DSH への提案として別に扱う）。
- オーナー以外の入力が入ったターンの承認カード（§7.2）は、ほかの承認と同じ見た目。i18n は en / ja。

## 10. 保存

- `dsh_bot_managed_sessions` を version 3 にする（`compatibleVersions: [1, 2]`）。
  - `sessions` の値に `archived?: true` を足す（§6.1）。
  - テーブル `relays`（キー requestId、値 `{ botId, sessionId, peerMessages }`）を足す（§2.1）。セッションの管理が終わったら消す。
- 書くのは今と同じく store のファイルだけ（設計ルール 53 と同じ形で、`relays` の書き込みも 1 つのファイルに閉じる）。

## 11. 元の仕様から変えること

| 元の仕様                                                      | 変えること                                               |
| ------------------------------------------------------------- | -------------------------------------------------------- |
| §5 Main からのメッセージ（source `bot-main-relay`、先頭の行） | `user` ＋ principal `dsh-bot`。先頭の行なし（§4.1）      |
| §5 `session_release` の `archive`                             | `session_archive` / `session_unarchive` に分ける（§6.1） |
| §5 `session_read` はツールの結果を出さない                    | 出す（§5.2）                                             |
| §9 子のプロンプトの「先頭の行で分かる」                       | 除く（§4.1）                                             |
| §10.7 ワークスペースへの先頭の行                              | 除く（§4.1）                                             |
| §10.8 オーナー以外の入力が入ったら拒否                        | オーナーの承認を求める（§7）                             |
| §13 `bot-main-relay` / `bot-peer-relay` の source             | 新しく書かない。ログに残っている過去の発言は今のまま読む |

## 12. 実装の場所（案）

| 何                                              | どこ                                                            |
| ----------------------------------------------- | --------------------------------------------------------------- |
| principal、Peer、アクセスの方針                 | `src/host/operator/principal.ts`、`peers.ts`、`access.ts`       |
| Remote の呼び出し（prompt、updateQueue、fork…） | `src/host/operator/session-ops.ts`                              |
| 添付の読み込みと受け取り                        | `src/host/operator/attachments.ts`、`fetch.ts`                  |
| 数字と今していること                            | `src/host/managed/stats.ts`、`activity.ts`                      |
| subagent                                        | `src/host/managed/subagents.ts`                                 |
| 承認                                            | `src/host/managed/approval.ts`（`createOwnerApprovals` を使う） |
| ツールの引数と結果の型                          | `src/internal.ts` の `SessionToolName` ほか                     |

## 13. 確かめること（実装の最初に）

- `typertGateway.invoke` と `connection.createPeer` を bot-core の Host から呼べること（LiveShare と同じ使い方）。
- `session/prompt` に `dsh-bot` の principal で送った発言が、DSH のチャットでユーザーの吹き出しになること。
- `fileUploads.uploadStream` / `uploadImageStream` の receipt を、別の Peer の `prompt` から使えること。
- goal と commands の Remote の resource（`session`）と action の名前。

## 14. 決めたこと（2026-12-01）

1. 子のモデルには、Main の発言とオーナーの発言の区別を見せない（§4.1）。子のプロンプト（delegated セクションと `bot:management` コンテキスト）には「このセッションには Main もオーナーも書く」とだけ書く。
2. オーナーが Web UI で Main に添付したものも、チャネルの受信と同じ inbox のフォルダに保存し、保存先を Main の発言の後ろに「Attached files, saved in your workspace:」で伝える（§4.2）。
3. 「このターンは許可」を入れる。`BotApprovalAction` に `allow-turn` を足す（`always` の意味は変えない）。カードの答えに `allow-turn` を出すのは、このカードの `actions` に入れたときだけ（§7.2）。

## 15. 実装で確定したこと（フェーズ 1）

### 15.1 §13 の確かめ（DSH 0.2.2-rc.5 のソースを読んで確かめた。実際に動かしての確認はまだ）

- **Peer と Gateway**: bot-core の Host から使える。`ctx.connection.createPeer({ principal, interactions: "none" })` で作った Peer は、bot-core の Context と一緒に消える。
  呼び出しは `typertGateway.invoke({ namespace: "session", method: "prompt", args: { request }, peer })`。`args` の名前は記述子の wire 名（`session/prompt` は `request`）と同じでなければならない。
  owner 以外の Peer の呼び出しは、Gateway が `remoteAccess.decide()` で確かめる。session の resource は `request.sessionId` で決まる。
- **source**: `session/prompt` で入った発言の source は `{ kind: "user", rpcId: <requestId>, clientTimeZone, principal }`。steer は `agent.steer`、queue は `agent.followup`。
- **アップロード**: `fileUploads.uploadStream` / `uploadImageStream` は Remote ではなく Host のメソッド。receipt は Peer ごとではなく Session ごとに持たれる。
  bot-core が直接呼んで作った receipt を、Peer の `prompt` の `{ type: "file", receiptId }` に使える。アップロードのための action はアクセス方針に要らない。subagent の Session には使えない。
- **チャット**: source の `kind` が `user` なら、principal があっても普通のユーザーの吹き出しになる（`dsh-client-ui-chat` の `conversation-nodes/message.ts`）。
  吹き出しの上を飾る slot `conversation.chat.user.before`（props は `{ source, kind }`）がある。§9 の「<bot> から」はこの slot で出せる。
- **goal**: namespace `goals`。method は `get` / `create` / `edit` / `pause` / `resume` / `complete` / `clear`。引数 `agentId` の lookup で resource は `session`。
- **commands**: namespace `commands`。`execute(agentId, line, submittedAttachments)` と `list(agentId)`。resource は `agentId` の `session`。
- DSH で source の principal を見るのは LiveShare（`share-viewer` だけ）、subagent の prompt、チャットの読み込みだけ。`dsh-bot` の発言が別のものとして扱われることはない。

### 15.2 実装

- **場所**: `src/host/operator/` に principal（`principal.ts`）、DSH の型（`dsh.ts`）、送るものの型（`contract.ts`）、Peer（`peers.ts`）、アクセス方針（`access.ts`）、prompt の呼び出し（`session-ops.ts`）、添付の読み込み（`attachments.ts`）。
- **inject**: bot-core の必須の inject に `connection`、`typertGateway`、`remoteAccess`、`fileUploads` を足した。
- **initiator**: Gateway の呼び出しとアップロードは `agents.withoutInitiator` の中で行う。Main のツール呼び出しの initiator を子のセッションに持ち込まないため（前の `sendMainMessage` と同じ）。
- **Peer**: ボットと via ごとに、最初に使うときに作る。消えていれば作り直す。ボットを削除したら消す。
- **アクセス方針**: bindings は、そのボットが管理しているセッション全部（target `bot` も `workspace` も、via `main` も `peer` も同じ）。action は `session/prompt` だけ。拒否の理由は `not-managed-by-this-bot`。
  subagent の子孫（§2.3）はまだ bindings に入れていない（§5.3 で足す）。管理の記録が変わるたびに `remoteAccess.invalidate()` を呼ぶ。peer の仕事でワークスペースを操作させない守りは、今までどおりツール層（`authority.ts`）にある。
- **relays**: `host/managed/store.ts` に入れた（設計ルール 53 を `relays` の書き込みにも広げた）。`peer` の route で送るときは、prompt を呼ぶ前に行を書き、DSH が断ったら消す。
  行を書けるのは管理中のセッションだけ。管理が終わったら、同じ書き込みでそのセッションの行も消す。ボットを削除したときも消す。
- **requestId**: bot-core が `randomUUID()` で作る（`src/index.ts` から渡す）。
- **本文**: 本文が空でなければ text の部分にし、そのあとに添付の receipt を並べる。
- **route**: Main の今のターンが peer から来たもの（今の `peerOriginOfAgent`）なら `peer`、そうでなければ `main`。
- **添付（§4.2）**: `attachments` の各パスを `readWorkspaceFile`（ワークスペースの外は読めない）で読む。拡張子が png / jpg / jpeg / gif / webp で、DSH が受け付ける種類なら画像、それ以外はファイルとして送る。
  検査はチャネルの受信と同じ `planAttachments` で、上限は `config.channels.attachments` と DSH の画像の上限。1 つでも読めない・大きすぎるときは、何も送らずにツールのエラーにする。
  `session_start` は、セッションを作る前に添付を読んで確かめる。
- **受信した画像の保存（§4.2、§14-2）**: `composePrompt` で画像もファイルと同じ inbox のフォルダに保存し、「Attached files, saved in your workspace:」の一覧に出す。
  Web UI で Main に添付したものも、bot-core の入力欄（`docs/specs/bot-main-composer.md`）から同じ `composePrompt` を通る。DSH の Session に届いた添付を後から拾う必要はない。
  添付があってボットの環境が使えないときは、画像だけでも断る（`environment-unavailable`）。
- **話者**: `spokenMessageOf` の話者に `main` を足した（principal `dsh-bot` の `user` の発言）。`session_read` では `you (Main)`、会話の検索（`conversation_*`）では `your Main session` と出る。
  `bot-main-relay` / `bot-peer-relay` の過去の発言は、今までどおり先頭の行を除いて `main` として読む。`MessageSourceMap` からこの 2 つの宣言は消した（新しく書かないため）。
- **子のプロンプト（§14-1）**: delegated セクションと `bot:management` から「先頭の行で分かる」という説明を除き、「Main もオーナーも書く」とだけ書いた。
  「peer の頼みを伝えるメッセージはそう書いてある」という行も除いた（もう書いていないため）。peer の仕事の制限は、ツール層が principal の `via: "peer"` と `relays` から今までどおりかける。
- **ノート**: `plugins/notes.ts` の「ユーザーの発言」は source の `kind` が `user` のものなので、Main の発言も含む。Main の発言が名指したノートも子に付く。
- **Main のタイムライン（残っていること）**: 画像も保存するので、Main のタイムラインでは画像が画像とファイルの両方に出る。重ねて出さないようにするのは後のフェーズで決める（§16.7 で直した）。

## 16. 実装で確定したこと（フェーズ 2）

### 16.1 DSH から読むもの（DSH 0.2.2-rc.5 のソースで確かめた）

- 読むのはすべて `src/index.ts` の `sessionQuery` から（設計ルール 55）。Agent を起こさずに読めるので、走っていないセッションもそのまま読める。
  - 発言: `inspectSession(id, (session) => session.deriveMessages())`。前は Agent を resume してから読んでいたが、やめた。
  - ログ: `observeSession(id, { projectionMode: "none" })` の events（今していること、present したファイル、session_fetch の対象）。
  - 投影: `observeSession(id, { projectionMode: "all" })` の `projections.values`。使うのは `sessionStats`、`modelSelection`、`goal`、`inbox`、`subagentCatalog`、`subagentTiming` だけ。
    形は `host/managed/observed.ts` の zod で確かめ、合わなければ失敗にする。DSH に無い投影は出さない。
  - コンテキスト: `inspectSession(id, (session) => tokenMeter.contextPressure(session))`。`tokenMeter` が無いときは出さない。
- モデルは `modelSelection.lastUsed`（最後のリクエストのモデル）。まだ一度も走っていなければ出さない。
- キューは `inbox` の投影（`next-step` を steer、`next-turn` を queue とし、steer を先に並べる）。item ID は DSH のメッセージ ID で、`session/updateQueue` の `itemId` と同じもの。
  誰が送ったか: source `user` で principal なしは owner、このボットの `dsh-bot` principal は you、それ以外（ほかの principal、notice など）は other。
- 今していること: ログの最後の `turn/start` からあとを読み、最後の `step/start` の step と、`tool/result` がまだ無い `tool/call`（名前と始まった時刻）を出す。ターンが閉じていれば出さない。
- goal: ID、revision、phase、blocked なら理由の文、`roundsStarted` と `maxGoalRounds`（「round 2 of 10」）。

### 16.2 session_read の形

- 頭の行の順: 状態 → Now → Queue → Figures → Goal → Subagents → Presented files → 待っている質問 → 発言。値の無い行は出さない。
- data（`kind: "messages"`）に `head`（`progress`、`queue`、`figures`、`goal`、`subagents`、`presented`）と `sessionId` を足した。値の無いものはキーごと無い。
- Figures の数字: tok/s は `decodeTokens / decodeMs`、最初のトークンは `ttftMs / ttftSteps`（どちらも分母が 0 なら出さない）。コンテキストは `pressureTokens` があれば出し、上限（`contextWindow`）があれば上限と % も出す。% は Main の表示と同じ計算で、文では整数に丸める。
- `session_list` の各行の末尾に `; context 25%`、data の各行に `contextPercent`（無ければ出さない）。1 つのセッションのコンテキストが読めなくても一覧は失敗させず、その行に `; context could not be read: <理由>`（data は `contextUnreadable`）を出す。

### 16.3 ツールの結果と添付（§5.2）

- ツールの結果は、tool ロールのメッセージごとに 1 件の発言（話者 `tool`）にした。ID は結果のメッセージ ID で、`message_id` と `offset` でほかの発言と同じく続きを読める。呼び出しごとに別の ID は作らない。
- 見出しは `--- tool <名前> [<ID>] (failed): <引数の要約>`。引数は JSON の各キーを `key=値` にし、値を 60 文字、全体を 200 文字で切る。JSON でなければ文字列のまま 200 文字で切る。呼び出しが見つからない結果は名前を出さない。
- 結果がまだ無い呼び出しは発言に出さず、頭の Now に出す。モデルの発言から `[called: …]` の行を除いた（ツールの発言に出るため）。文の無い、呼び出しだけのモデルの発言は出さない。
- 添付: 発言ごとに `[image <名前>, <大きさ>, attachment <ID>]`、`[file …]` の行を出す。ID は DSH の `attachmentId`。名前の無い画像は名前を出さない。

### 16.4 subagent（§5.3）

- 子孫は DSH の `listDescendants` と同じ順（catalog の順の前順）でたどる。`external` はたどらない（ローカルの Session が無い）。読めない子は「could not be read」として出し、その下はたどらない。
  走っているかとかかった時間は子の `subagentTiming`（`active` があれば running、時間は `settledMs` と開いているターンの長さの和）。
- `subagent` に渡せるのは、管理中のセッションから数えたパス（`look/deep`）か子の Session ID。名前だけの指定はパスの 1 段目と同じ。ほかのセッションの子は探せない。
- `session_read` の `subagent` は `interaction_id` と一緒に使えない（質問は管理中のセッションのものだけ）。子を読むときは待っている質問を出さず、状態は Agent の status。
- 送る: DSH の namespace は `subagents`（`subagent` ではない）。`subagents/prompt` の args は `{ request: { requestId, childSessionId, delivery, content, clientTimeZone } }`、`subagents/interruptByUser` は `{ childSessionId }`。送れるのは `continuable` の子だけ。
- `subagents/prompt` の content は文と画像（base64 のまま）だけを受け付ける。アップロードの receipt は使えない（DSH が receipt を解かない）ので、子にファイルは送れない。画像以外の添付はツールのエラーにする。
- 子に送るときは `relays` を書かない（`relays` は管理中のセッションの行だけ）。peer の仕事なら Peer は今までどおり `via: "peer"`。
- アクセス方針: `bindings()` は同期で呼ばれ、catalog は非同期でしか読めない。そこで `session_read` などで子孫をたどったときに、見つけた子を管理中のセッションごとにメモリに覚え（`host/operator/descendants.ts`）、変わったら `remoteAccess.invalidate()` を呼ぶ。
  bindings は管理中のセッション（role `dsh-bot:managed-session`、action `session/prompt`）と、そのセッションの覚えた子孫（role `dsh-bot:managed-subagent`、action `subagents/prompt` と `subagents/interruptByUser`）。管理が終わったセッションの子孫は忘れる。
- ワークスペースのセッションの子への操作も、管理中のセッションと同じくツール層で確かめる（元の仕様 §10.8）。

### 16.5 session_fetch（§5.4）

- 引数は `session_id`、`attachment_id` に加え、`subagent?`（子孫のログのものを取るため。ID はそのセッションのログの中だけで決まる）。
- 取れるもの: そのセッション（または子）のログの `user/message`、`assistant/message`、`tool/result` にある画像とファイル、と `deliverables/presented` のファイル。ほかの ID は「attachment か present したファイルではない」で失敗する。
- present したファイルの ID は `presented-<イベントの seq>-<何番目か（1 から）>`。`session_read` の Presented files に出す。
- 読み方: 画像は DSH の `attachments.readImage`、ファイルは `attachments.readFileStream`。present したファイルは記録された絶対パスだけを読む。DSH は present のときにシンボリックリンクを解いたパスを記録するので、そのパスが今は通常のファイルでなければ（リンクに差し替えられたなど）読まずに失敗する。target `bot`（とその子）はボットの環境の fs、target `workspace`（とその子）は Host の `fs`（bot-core が `fs` を inject する）。
- 読み方はストリーム。presented は `fs.readByteRange`（4 MiB ずつ）、file の添付は `attachments.readFileStream`、画像は `attachments.readImage`（1 つのチャンクとして同じ道に流す）。全体を 1 つの `Uint8Array` にしない。
- presented は読み終えたあとにもう一度 `stat` し、開始時の `version` と比べる。違っていれば（読み終えるまでの差し替え）`changed while it was read` で失敗し、`.partial` を残さない。
- 大きさの上限は `sessions.fetch.maxBytes`（チャネルの受信とは別、既定 1 GiB、最大 4 GiB）。わかっている大きさ（presented は `stat`、file は添付の `bytes`、画像は読み終えた大きさ）で先に確かめ、読みながらも確かめる。宣言より多い・少ないときは「changed while it was read」で失敗する。
- 空き容量: 書き始める前に VM で `df -Pk` を見て、必要な MiB より空きが少なければ `the inbox needs N MiB but only M MiB is free` で断る。
- sha256: Host は転送しながらハッシュを計算する（`sha256()` を注入）。VM のスクリプトは `.partial.<id>` に書き、`sha256sum` と `wc -c` を `<sha256> <bytes>` の 1 行で返す。Host が自分の値と照合し、一致したときだけ別の `sh` で空いている名前へ `mv` する。一致しなければ `rm` して失敗にする。結果の文と data に sha256 を出す。
- VM 側のスクリプトは 4 つ（空き容量、受け取り、確定、破棄）。一時ファイルの名前は Host が作って渡すので、中断・失敗のときは Host が新しい時間制限の `sh` で消せる。
- 時間切れ: 全体 60 秒ではなく、最後に 1 バイト動いてから `SESSION_FETCH_STALL_MS`（60 秒）で打ち切る。`operatorReads.signal` の中断は今までどおり効く。
- 書き先は `<workspace>/.inbox/sessions/<管理中のセッションの ID>/`（仕様の `inbox/` は実際には `.inbox/`）。名前はチャネルの受信と同じく整え、同じ名前があれば `名前 (2).拡張子` のように空いている名前にする。
  名前の無い画像は `<attachmentId>.<拡張子>`。返すのは保存したパス、名前、バイト数、sha256。

### 16.6 通知（§8）

- ターンの終わりの通知に、そのターンで present したファイルの数を足す: `turn completed; presented 2 files; fetch them with session_fetch. Read it with session_read.`（1 件なら `1 file; fetch it`）。
- 数えるのは管理中のセッション自身の `deliverables/presented` だけ（子の present は数えない）。

### 16.7 Main のタイムラインの画像（フェーズ 1 の残り）

- 画像は「画像」（サムネイル）にだけ出し、ファイルの一覧からは除く。サムネイルの方が中身がわかり、チャネルの画像の見え方とも同じため。
- そのために、保存したファイルの一覧で画像の行に印を付けた: `- <パス> (<大きさ>, image)`。タイムラインはこの印の行をファイルに出さない。名前で照らし合わせないので、同じ名前の画像が並んでも重ならない。モデルにはこの行がそのまま見え、画像の保存先もわかる。

### 16.8 場所

- `host/managed/`: `observed.ts`（DSH の投影の形）、`activity.ts`（今していること）、`stats.ts`（数字）、`queue.ts`、`subagents.ts`、`deliverables.ts`（添付と present の ID）、`head.ts`（頭の部分の文）、`reading.ts`（読む元をまとめる）。
- `host/operator/`: `descendants.ts`（覚えた子孫）、`fetch.ts`（session_fetch）、`inbox.ts`（VM のスクリプトと、ストリームで受け取る口）、`progress.ts`（進まない時間の見張り）。`host/channels/inbox-shell.ts` はチャネルの受信のための `createShellInboxWriter` だけを持つ。`sh` の起動と書き込みは `host/shell-process.ts` に分け、チャネルの受信と session_fetch で共有する。

## 17. 実装で確定したこと（フェーズ 3）

### 17.1 DSH の Remote（DSH 0.2.2-rc.5 のソースで確かめた）

- 呼ぶ Remote と args（wire 名）:
  - キュー: `session/updateQueue` に `{ request: { sessionId, itemId, action } }`。edit は文だけを受け付ける（DSH が文以外を断る）。edit すると元の発言の添付は消える。steer は、その発言が次のターンを待つ側にあり、ターンが走っているときだけ通る（ほかは `session/steer-unavailable`）。
  - 続ける: `session/prompt` に `content: []`、mode `queue`。DSH は source `retry`（principal つき）の空の発言として入れる。続けられないときは `session/agent-busy`（理由 `NO_CONTINUABLE_FAILURE_OR_PENDING_INPUT`）。中身が無いので session_read には出ない。
  - アーカイブ: `workspace/archiveSession` に `{ request: { sessionId, stopActivity: true } }`、解除は `workspace/unarchiveSession` に `{ request: { sessionId } }`。resource は `request.sessionId` の session。
  - fork: `session/fork` に `{ request: { sessionId, atSeq? } }`、返り値は `{ sessionId }`。rename は `session/rename` に `{ request: { sessionId, title } }`。
  - goal: `goals/create` に `{ agentId, request: { objective, maxGoalRounds? } }`（返り値 `{ ref }`）、`goals/edit` に `{ agentId, ref, request }`、`goals/pause`・`resume`・`complete` に `{ agentId, ref }`（返り値は goal の view）、`goals/clear` に `{ agentId, ref }`（返り値は ref）。
  - コマンド: `commands/execute` に `{ agentId, line, submittedAttachments: [] }`。返り値は `{ commandId, result }`。名前が解けないときは `undefined`。
  - 返り値の形は `host/operator/results.ts` の zod で確かめ、合わなければ失敗にする。
- アクセス方針の role `dsh-bot:managed-session` の action: `session/prompt`、`session/updateQueue`、`session/fork`、`session/rename`、`workspace/archiveSession`、`workspace/unarchiveSession`、`goals/create`・`edit`・`pause`・`resume`・`complete`・`clear`、`commands/execute`。
- **アーカイブ済みのセッションへの送信**: DSH は prompt を断らずに受け付け、`ArchivedSessionGate` がステップを断る。ターンはリクエストを出さずに終わる。分かりにくいので、bot-core のツール層で断る（§17.2）。
- **アーカイブの順序**: `workspace/session-archived` は `archiveSession` の中（アーカイブが保存されたあと、呼び出しが返る前）に出る。解除では、保存の前に `workspace/session-unarchiving` が出る。
- **fork**: DSH は元の Session のログの先頭部分を写した新しい Session を `agents.create` で作る。ID は DSH が決め、header は `parentSession` なし・`isSeeded: true`・プリセットは元と同じ。モデルは写したログの `model/selection`・`request/header` から元と同じになる。
  権限の projection（`permissions`、`sandboxMode`、`approvalState`）も写したイベントを畳み込み、`session/end-seed` があるので既定の権限で書き直されない。ワークスペースのセッションの fork も、bot-core が作るときに書いた許可の権限のままになる。
  ワークスペースは、元のセッションが入っているワークスペース（subagent の Session なら祖先のもの）に `attachSession` で入れる。入れられないときは `session/workspace-attach-failed`。`atSeq` はそのイベントを含む。ターンの途中で切ると、DSH が閉じるイベントを足す。

### 17.2 実装

- **場所**: 新しいツール 8 つ（`session_queue`、`session_continue`、`session_archive`、`session_unarchive`、`session_fork`、`session_rename`、`session_goal`、`session_command`）の引数と処理は `host/managed/operations.ts`。ほかに `forks.ts`（fork 中の印）、`in-flight.ts`（呼び出し中の印の数え方）、`goal-ends.ts`（goal の終わりの読み取り）、`tool-args.ts`（引数の検査とエラー）、`host/operator/results.ts`、`refusal.ts`（DSH の RemoteError の読み取り）。fast mode のツールは `session_fast_mode`（docs/specs/bot-session-fast-mode.md）。
  ツール層は DSH の呼び出しを `ManagedToolsDeps.operator`（`SessionOps`）にまとめた。
- **共通**: どの操作も管理中のセッションだけ、ワークスペースのセッションはオーナーだけのターンだけ（今までの `authority`）。Peer の route は session_send と同じ。
- **アーカイブ済み**（`archived: true`）のセッションには、session_send（subagent へも）・continue・queue・goal・command を「session_unarchive で戻してから」と断る。read・fetch・fork・rename・stop・release・unarchive は使える。
- **session_queue**: 誰が送ったかは session_read のキューと同じ判定（principal の botId が同じなら via は問わず自分）。edit には message が要り、remove と steer には付けられない。
- **session_continue**: 理由 `NO_CONTINUABLE_FAILURE_OR_PENDING_INPUT` は「失敗したターンが無いか、もう待っている発言がある」と書く。ほかの理由は DSH の message をそのまま出す。
  peer の route で続けるときは、送るときと同じく requestId で `relays` に行を書く。発言者の分類（§3）は、principal の付いた `retry` を `user` と同じく principal で分ける（`via: "main"` は system、`via: "peer"` は peer）。principal の無い `retry`（オーナーの「続ける」）は今までどおり数えない。peer のために続けたターンの通知が peer 由来のまま Main に届くようにするため。
- **アーカイブ**: `ManagedSessions.archiveByMain` が印を付けてから呼ぶ。印がある間の `workspace/session-archived` では管理を終えない。呼び出しが成功したら `archived: true` を書き、失敗したら印を消して記録は変えない。
  走っていたセッションには `follow.stopping` を付け、止めたことによる cancelled の通知を出さない。`workspace/session-unarchiving` では、誰が解除しても `archived` を消す。オーナーが解除してからアーカイブし直すと、オーナーのアーカイブとして管理が終わる。session_list では状態の代わりに `archived` と出す。
  `targetOf` は管理を始めるとき（entrust・start）にしか呼ばれないので、管理中のアーカイブ済みの記録はここを通らない。直す所はなかった。アーカイブ済みのセッションを新しく任せることは今までどおり断る。
- **session_fork**: `at_message` には session_read に出る発言の ID を渡す。オーナー・Main・通知・モデルの発言に加えて、ツールの結果の ID も受け付ける（その結果までを写す）。session_read に出ない ID は断る。
  ID は、ログの `user/message`（`data.id`）、`assistant/message`・`tool/result`（`data.message.id`）のイベントの seq に変える。
  手順は fork（`MainForks.during(botId)` の中で呼ぶ）→ `ManagedSessions.start`（同じ target と回答者、origin `main`、label は title）→ 新しいセッションへ `session/rename`。rename は管理を始めて bindings に入ってから呼ぶ。
  start に失敗したら「DSH は fork したが管理できない」、rename に失敗したら「管理は始めたが題を付けられない」をツールのエラーにする。作ったセッションは消さない。
- **startedBy**: `agent/created` の listener は、header が `isSeeded` で、そのボットの fork の呼び出しが走っている間に作られたボットのセッションを `startedBy: "main"` で記録する。同じボットのセッションをオーナーが同じ時に Web UI で fork すると、そちらも Main のものとして記録されることがある（既知の制限）。
- **session_rename**: DSH の題と、記録の label（通知と session_list に使う）の両方を変える。オーナーが Web UI で変えた題は、今までどおり label に入れない。
- **session_goal**: edit には objective と max_rounds の少なくとも一方が要る。create には goal_id と revision を付けられない。Main 自身の変更は `follow.ownGoalChange` で包み、その間の `goal/change` は通知しない。
  goal の周回の発言は source `goal` で、発言者の分類に入らない。そこで peer の route（peer の仕事のターン）では、周回を動かす create・edit・resume を断る。pause・complete・clear はできる。
  target `bot` のセッションでも create・edit・resume を断る（§6.3 の案 B）。断るのは `call.session` の確かめの中で、承認を聞く前。session_goal は subagent を受け付けないので、見るのはいつも管理中のセッション（子の親）の target。pause・complete・clear はできる。
- **goal の通知**: `goal/change` のうち operation `complete`（phase `complete`）と `block`（phase `blocked`）を拾う。ターンの途中なら、ターンの終わりの通知に `; goal complete` または `; goal blocked: <理由>` を足す。
  ターンの外で起きたときは単独で `goal complete. Read it with session_read.` のように通知する。round-limit の block はターンの終わりのあとに書かれるので、こちらになる。
- **session_command**: allow-list は `SESSION_COMMANDS`（`compact` だけ）。名前は DSH と同じ正規表現で取り出す。結果（success / error と文）は data で返し、error でもツールのエラーにはせず、文に `/compact failed: …` と書く。DSH が名前を解けなかったときはツールのエラーにする。
- **session_release** の `archive` 引数はなくした（渡すと引数のエラー）。

### 17.3 session_read の数え方（フェーズ 2 の課題）

- `limit`（既定 10、最大 50）は、人とセッションの発言（オーナー・Main・通知・モデルの発言）だけを数える。ツールの結果は数えない。
- 見せる範囲は、limit で外れた最後の発言の直後から。そこからあとのツールの結果のうち新しいものを `tools` 件（既定 5、最大 50、0 なら出さない）まで結果つきで出す。
  ほかの結果は、あった場所に `(3 tool results left out: bash ×2, read; ask for more with tools)` の 1 行でまとめる。data は `toolsLeftOut`（`before` は次に出る発言の ID で、末尾なら無い。件数と、ツール名ごとの件数）。
- `(N earlier messages left out)` は発言だけを数える。`tools` は after・limit と同じく message_id・interaction_id と一緒に使えない。

## 18. 実装で確定したこと（フェーズ 4）

### 18.1 承認（§7）

- **場所**: ターンからの判定は `host/managed/authority.ts`（`workspaceAuthorityOf`。結果は `owner` / `unseen` / `outsiders`）、ゲートは `host/managed/approval.ts`（`createWorkspaceGate`）、カードの文は `approval-texts.ts`、操作の型は `actions.ts`（`SessionAction`）、「このターンは許可」と呼び出し中の承認の記録は `approved-turns.ts`（メモリだけ）、ツールの呼び出しごとの確かめは `call.ts`（`openManagedCall`）。
- **ツール層**: 呼び出しごとに `ManagedCall` を開き、セッションを使う所はすべて `call.session(id, 操作)`、`session_start` は `call.start(target, 操作)` を通る（新しい 8 ツール、subagent への送信・停止、session_fetch も同じ）。target `bot` はゲートが素通しにする。
  同じ呼び出しの中で同じセッションを 2 度確かめても、聞くのは 1 回（session_fork の start と rename は承認の中で動く）。
  どうせ失敗する呼び出しにはカードを出さない。承認を聞く前に、アーカイブ済み・アーカイブ済みでないこと、引数の組み合わせ、許可されていない Workspace とモデル、回答者がオーナーのセッションへの session_answer、allow-list に無いコマンド、peer の route での goal の create・edit・resume、target `bot` のセッションでの goal の create・edit・resume を断る。
- **ターンの出どころ**: `turns/parties.ts` の `PartyTurn` に `outsiders` を足した。オーナー以外の入力（区分 `other` / `peer`）ごとに、チャネルの発言は見出しの中身（`Discord · DM · Bob (@bob)`）、notice は種類（コネクタのイベント・heartbeat・Space・peer）と source の `summary`、principal のある発言は peer の中継かほかの利用者（principal の kind）を記録する。カードでは同じものを 1 行にまとめる。
- **カード**: subject `workspace_session`、場所は Main セッション（`main: true`。Web UI とチャネルのホーム）。問いは「<bot> が Workspace「<名前>」のセッションを操作しようとしています」。Workspace の名前は許可の一覧から引き、見つからなければ ID を出す。
  詳細は「操作」「セッション」（label と ID。start には無い）、操作の要点（送る文・指示・目的は 1 行にして 300 文字まで、fork の範囲、周回の上限）、「このターンに入った、オーナー以外の入力」。archive と stop は「走っている作業は止まる」と書く。goal の create と resume は「周回して作業を続ける」と書く。
  詳細の Markdown は、ほかの人やモデルが書いた文字（チャネルの名前、イベントの要約、送る文、題、ID）の記号（バックスラッシュ、バッククォート、`*` `_` `[` `]` `<` `>` `~` `|` `#`）をバックスラッシュで打ち消して入れる。カードの見た目を書き換えられないようにするため。
- **ボタン**: 「今回だけ許可」（allow-once。このカードは `allowLabel` で ja を「今回だけ許可」にした）/「このターンは許可」（allow-turn）/ 拒否。`OwnerApprovalKind` に `allowTurn` を足し、`true` のときだけ `actions` に `allow-turn` が入る。設定と Spaces は `false` で、今までと同じ。承認の答えに `scope`（`once` / `turn`）を足した。Main の答え（via main）は受けない。
- **順番**: 同じ Main セッションで承認を待つ呼び出しは 1 つずつ聞く（`host/serial.ts`）。並べて呼んだツールでも、先の答えが「このターンは許可」なら後のものは聞かない。
- **答えのあと**: 答えが来たときにターンが変わっていたら（番号が違う、または終わった）、「答えの前に取り下げられた」で失敗にする。取り下げ（呼び出しが止まった）も同じ文。拒否は「オーナーが断った。別の方法で同じことをしない」。
- **このターンは許可**: Main セッションと `turn` の番号で覚え、Main セッションのターンの境目（始まりと終わり）、Agent が idle になったとき、Agent が消えたとき（`agent/disposed`）に消す。
- **session_list**: 承認を聞かない。`outsiders` のターンで承認済みでなければ、ワークスペースの行と許可された Workspace の代わりに 1 行（`Workspace sessions are not listed: this turn took in a message from someone other than your owner, so each use of a Workspace session in it waits for your owner's approval.`）を出す。`unseen` は今までどおり拒否の理由を出す。
- **中断**: `CallSessionTool` に `signal`（DSH の `exec.signal`）を足した。ターンが止まると承認のカードは取り下げられる。
- **プロンプト**: `## Sessions you manage` に「オーナー以外の入力が入ったターンでは、Workspace のセッションの操作はオーナーの承認を待つ。断られたら別の方法でしない」の 1 文を足した。

### 18.2 Gateway の二重の守り

- `createBotAccessPolicy` に `approved(botId)` を足した。via `peer` の Principal の bindings には、ワークスペースのセッション（とその子孫）を、そのボットが承認中のときだけ入れる。承認中とは、allow-once で許した呼び出しが走っているあいだ、または allow-turn のターンのあいだ。target `bot` のセッションはいつも入れる。
- via `main` の bindings は承認の前後で変えない。via `peer` の Peer は peer から来た仕事にだけ使われ、そのターンでは必ず承認が要るので、Gateway でも形として守れる。via `main` のターンはオーナーだけのターンなら承認が要らない。承認の要不要はターンの入力で決まるので、bindings に写すとツール層の判定を二重に持つことになる。そのため via main はツール層だけが守る。
- 承認の記録が変わるたびに（呼び出し中の承認の始まりと終わり、ターンの承認、その取り消し）`remoteAccess.invalidate()` を呼ぶ。

### 18.3 吹き出しの飾り（§9）

- `conversation.chat.user.before` の chain に登録した（`client/wiring/message-origin.ts`）。select は row の kind が `user` で、source が `user` かつ principal が `dsh-bot` のとき、その botId を返す（steering の row と `retry` は出さない）。principal の読み取りは `shared/bot-principal.ts` に移し、Host とブラウザで同じものを使う。
- 出すのは「<ボット名> から」（en: `From <bot>`）。名前は bot-core のブラウザのボットの一覧から引き、一覧に無ければ（消えた、まだ読めていない）何も出さない。見た目は LiveShare の行と同じ控えめな 1 行（右寄せ、tertiary の色、二次の文字の大きさ、はみ出したら省略）。
- 頼っている DSH のファイル（`MessageItem.tsx`、chat の `contract/slots.ts`）を `client/upstream.ts` に足した。
- **チャネルのカード**: Discord と Matrix の承認カードにも `allow-turn` を足した。Discord はボタン（primary）、Matrix はリアクション 🔂。Web UI のカードでは「今回だけ許可」が primary のまま。

## 19. 実装で確定したこと（確認のあとの直し）

### 19.1 管理中のセッションの通知の出どころ

- 確認で見つかったこと: peer の頼みをオーナーが承認して Main がワークスペースのセッションへ送ると、そのターンの終わりの通知が `bot-session`（system）で届いた。そのため Main は通知のターンで承認なしに session_read し、中身を peer_send で返せた。ターンの入力を追っていたのがボットのセッションだけだったため。
- ターンの入力を追うセッションに、管理中のセッション（target `workspace` も）とその subagent の子孫を足した（`host/managed/turn-origin.ts` の `turnsTracked`）。入力の区分はボットのセッションと同じ（§3）。
- 通知の出どころは、target によらず、そのセッションの最後のターンで決める（`noticeOriginOf`）。peer の入力が入ったターンなら `bot-peer-session` と peerMessages（`relays` から）で届く。
  ターンの終わり（present の数と goal の終わりを含む）、ターンの外の goal の終わり、Main が答える質問、DSH の UI でオーナーを待つ質問と承認（今までは出どころなし）が、すべてこの規則を通る。DSH で待つものは、待っている Agent（subagent ならその子）のターンで決める。
- 入力が 1 つも区分されないターン（goal の周回、principal の無い `retry`、子の結果だけで始まったターンなど）は、同じセッションの前のターンの区分を引き継ぐ。peer の仕事の続きが、次のターンで出どころを失わないようにするため。Main のセッションも同じ。
  引き継いだターンは `PartyTurn.carried` が `true`。bot_settings は今までどおり、そのターン自身の入力が無ければ変えられない（`settingsTurnOf` は `undefined`）。
- subagent の子（`header.origin` が `subagent`）で、principal も `rpcId` も無い `user` の発言（親の委任文）は、親のターンの区分を引き継ぐ。親に届く `subagent-settled` と `agent-message` は、`senderSessionId` の子の最後のターンの区分を引き継ぐ。bot-core がそのターンを見ていなければ何も足さない。
- 承認（§7）は今までどおり Main のターンの入力で決まる。通知が `bot-peer-session` で届くので、通知のターンでワークスペースのセッションを使うにはオーナーの承認が要る。
- bot-core がターンの始まりを見ていないセッション（ターンの途中で任された、DSH を立て直した）の通知は、今までのボットのセッションと同じく peer の出どころ（peerMessages は空）で届く。
- 残ること:
  - オーナーだけのターンで読んだワークスペースの中身は Main の文脈に残り、あとの peer のターンで使えてしまう（§7.3 と同じく規則の外）。
  - 通知の文そのものに、ワークスペースのセッションの `turn failed: <理由>` と `goal blocked: <理由>` が入る。出どころが peer なら Main のそのターンは承認が要るが、文は承認の前に Main に見える。

### 19.2 subagent の時間

- 確認で見つかったこと: 走っている子の時間（「running, 5.9 s」）が、Now のツールの時間（36 s）より短かった。`subagentTiming` の `active.through` は「今」ではなく、投影が最後に畳み込んだイベントの時刻だったため。
- DSH の Web UI（`SubagentHeaderLineage.tsx` の `activityDuration`）と同じにした。走っているかは Agent の status（`running`）で決め、走っている子は `settledMs` に「今 − `active.since`」を足す。走っていない子で `active` が残っているもの（閉じていないターン）は `through` までを足す。
- 「今」と status は `SessionSourcesDeps` の `now` と `running` で注入する（`src/index.ts` から渡す）。

### 19.3 subagent への委任文の話者

- 確認で見つかったこと: subagent の最初の委任文が session_read で `owner` と出た。DSH はこの発言を principal も `rpcId` も無い `user`（`{ kind: "user" }`）で入れるため（`dsh-subagent` の `manager.ts`）。
- DSH のソースで確かめた印: 委任文は子の Session（`header.origin` が `subagent`）の、自分のログ（`inheritedEventCount` より後）で最初の、principal も `rpcId` も無い `user` の `user/message`。オーナーが Web UI で子に送る発言（`subagents/prompt`）には `rpcId` があり、Main の発言には principal がある。fork の子は親のログの先頭を写すので、写した部分は数えない。
- session_read で subagent を読むときだけ、ログからこの発言の ID を探し（`host/managed/delegation.ts`）、話者 `parent`（表示は `parent session`）にする。写した部分の発言とオーナーの発言は今までどおり。管理中のセッションそのものを読むときは変えない。
- ターンの区分（§19.1）でも、子の委任文は同じ形（principal も `rpcId` も無い `user`）で見分ける。
- 親や兄弟の `send_message`（source `agent-message`）は今も session_read に出ない。

### 19.4 ボットのセッションの goal の道具（入れていない。案 B に決めた: 2026-12-02）

- 確認で見つかったこと: Main が session_goal で goal を作っても、ボットのセッションの子には `update_goal` が無く、goal は周回の上限でしか終わらない。
- 理由: DSH の goal の道具（`@deepseek-ai/dsh-tool-goal`）は Host の行ではなく、プリセットの行（Web UI の standard などの preset に入っている）。ボットのプリセットの雛形（`host/preset/default-template.ts`）には入れていない。
- 入れない理由: ボットのプリセットはボットに 1 つなので、行を足すと Main、スケジュールの実行、オーナーが使うセッションのすべてに道具と `tool:goal` の system prompt の節が入る。DSH の `create_goal` は、ターンに source `user` の発言があれば人の指示とみなすので、チャネルの他人の発言や peer の中継（principal 付きの `user`）でも goal を作れてしまい、§17.2 の「peer の route では create・edit・resume を断る」を回り込む。プリセットの digest も変わり、すべてのボットが登録し直しになる。
- 決めたこと（案 B、2026-12-02）: 道具は入れない。session_goal の create・edit・resume を target `bot` のセッションでは承認の前に断り、goal はワークスペースのセッションでだけ使う（§6.3、§17.2）。pause・complete・clear は target `bot` でも使える。ツールの説明と Main のプロンプト（`## Sessions you manage`）にも、goal はワークスペースのセッションだけと書いた。
- 将来の案（案 A）: bot-core の行（`plugins/sessions.ts` と同じ形）に `update_goal` の `complete` / `blocked` だけを持つ道具を置き、Main が管理中のボットのセッション（delegated）の Agent にだけ見せる。周回のターンでだけ DSH の `goals` の complete / block を呼ぶ。

### 19.5 承認カードが出ている間の停止（調べただけ）

- 確認で見つかったこと: 承認カードが出ている間、ボットのページに Stop が無く、Web UI から Main のターンを止められない。
- 調べた結果: 今回の `workspace_session` だけではなく、bot-core のすべてのカード（設定と Spaces の承認、質問、plan review、`workspace_session`）で 0.3.0 から同じ。bot-core のカードは DSH の `conversation.composer` の slot に、待っている interaction（`pendingInteraction`）があるときだけ入り、入力欄（停止ボタンのある `MainComposer`）の代わりに出る（`client/wiring/interactions.ts`）。このブランチで変えたのはカードのボタン（`allow-turn`）だけ。
- DSH の側: Esc の停止は、待っている interaction があると効かない（`dsh-client-ui-conversation` の `stop-shortcut.ts`。ソースで確かめた）。DSH 自身の承認と質問のカードでも Stop が隠れるかは、実際の画面ではまだ確かめていない。
- 今止める道として考えられるもの（まだ確かめていない）: カードで拒否する（ツールが失敗し、ターンは続く）、チャネルの `/stop`、セッションを止めてアーカイブする。

### 19.6 カードの詳細のバックスラッシュ

- 確認で見つかったこと: `workspace_session` のカードの詳細で、送る文の `ask_user_question` が Web UI で `ask\` と出て、続きが斜体になった。§18.1 のとおり Host は記号を `\_` の形で打ち消すが、Web UI の Markdown の読み取り（`client/markdown.ts`）がこの打ち消しを読んでいなかったため。
- カードの文（`BotChannelText`）の Markdown は、CommonMark のバックスラッシュの打ち消し（ASCII の記号の前の `\`）を使う。チャネルごとの描き方をこれにそろえた。
  - Web UI: `client/markdown.ts` が、ASCII の記号の前の `\` を消し、その記号をただの文字として読むようにした。打ち消した記号は、強調・コード・リンクの始まりにも終わりにもならない。コードの中の `\` はそのまま残す。リンクの URL と、文の中に書いた URL でも打ち消しを外す。文の中の URL は `\` で終わらない（`\<https://…\>` の `\>` は URL に入れない）。英数字・空白・日本語の前の `\` は残す。
  - Matrix: markdown-it で HTML にするので、もとから CommonMark どおり（テストで確かめた）。
  - Discord: 詳細をそのまま embed に入れる。`\` の打ち消しは Discord が読む。
- ほかのカード: 設定と Spaces の承認、質問、plan review の詳細も同じ `MarkdownView` で描く。これらの文は Host が `\` で打ち消していないので、見た目は変わらない。変わるのは、`\` のすぐ後に記号を書いた文だけで、その文も CommonMark と同じ見た目になる。ファイルのプレビュー、メモ、Main のタイムライン、グループのメッセージ、リリースノートも同じ部品を使うので、同じ扱いになる。
