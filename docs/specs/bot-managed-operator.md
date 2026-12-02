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

| 入力 | 区分 |
| --- | --- |
| `user`、principal なし | 今のまま（ヘッダで `owner` / `other`） |
| `user`、principal `dsh-bot`、`via: "main"` | `system`（今の `bot-main-relay` と同じ） |
| `user`、principal `dsh-bot`、`via: "peer"` | `peer`（今の `bot-peer-relay` と同じ） |
| `user`、ほかの principal | `other` |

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
- ボットの環境の `inbox/sessions/<session_id>/` に書き、そのパスを返す。Main はそのあと自分の `present` でチャネルに送ったり、画像を読んだりできる。
- target `workspace` の `present` のファイルは Host のパスにある。bot-core は DSH の `fs`（Host）で、presented として記録されたパスだけを読む。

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

| 元の仕様 | 変えること |
| --- | --- |
| §5 Main からのメッセージ（source `bot-main-relay`、先頭の行） | `user` ＋ principal `dsh-bot`。先頭の行なし（§4.1） |
| §5 `session_release` の `archive` | `session_archive` / `session_unarchive` に分ける（§6.1） |
| §5 `session_read` はツールの結果を出さない | 出す（§5.2） |
| §9 子のプロンプトの「先頭の行で分かる」 | 除く（§4.1） |
| §10.7 ワークスペースへの先頭の行 | 除く（§4.1） |
| §10.8 オーナー以外の入力が入ったら拒否 | オーナーの承認を求める（§7） |
| §13 `bot-main-relay` / `bot-peer-relay` の source | 新しく書かない。ログに残っている過去の発言は今のまま読む |

## 12. 実装の場所（案）

| 何 | どこ |
| --- | --- |
| principal、Peer、アクセスの方針 | `src/host/operator/principal.ts`、`peers.ts`、`access.ts` |
| Remote の呼び出し（prompt、updateQueue、fork…） | `src/host/operator/session-ops.ts` |
| 添付の読み込みと受け取り | `src/host/operator/attachments.ts`、`fetch.ts` |
| 数字と今していること | `src/host/managed/stats.ts`、`activity.ts` |
| subagent | `src/host/managed/subagents.ts` |
| 承認 | `src/host/managed/approval.ts`（`createOwnerApprovals` を使う） |
| ツールの引数と結果の型 | `src/internal.ts` の `SessionToolName` ほか |

## 13. 確かめること（実装の最初に）

- `typertGateway.invoke` と `connection.createPeer` を bot-core の Host から呼べること（LiveShare と同じ使い方）。
- `session/prompt` に `dsh-bot` の principal で送った発言が、DSH のチャットでユーザーの吹き出しになること。
- `fileUploads.uploadStream` / `uploadImageStream` の receipt を、別の Peer の `prompt` から使えること。
- goal と commands の Remote の resource（`session`）と action の名前。

## 14. 決めたこと（2026-12-01）

1. 子のモデルには、Main の発言とオーナーの発言の区別を見せない（§4.1）。子のプロンプト（delegated セクションと `bot:management` コンテキスト）には「このセッションには Main もオーナーも書く」とだけ書く。
2. オーナーが Web UI で Main に添付したものも、チャネルの受信と同じ inbox のフォルダに保存し、保存先を Main の発言の後ろに「Attached files, saved in your workspace:」で伝える（§4.2）。
3. 「このターンは許可」を入れる。`BotApprovalAction` に `allow-turn` を足す（`always` の意味は変えない）。カードの答えに `allow-turn` を出すのは、このカードの `actions` に入れたときだけ（§7.2）。
