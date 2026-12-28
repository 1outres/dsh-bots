# Redmine コネクター 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 実装済み。`feat/connector-redmine` で入れる。bot-core の credential 型の接続（bot-connector-outline.md 2 章）をそのまま使い、bot-core は変えない。
調査の記録: `dsh-bots-wt/_notes/redmine-api.md`（Redmine 5.1-stable と 7.0-stable のソース）。

## 目的

- ボットが、セルフホストの Redmine のチケット・作業時間・Wiki・添付を読み書きできるようにする。読む操作とファイルのアップロードは自由にし、ほかの人に見える操作と通知が出る操作は Ask にする。
- 接続は API キーで行う。1 つの接続が 1 つのサーバ（base URL）と 1 人のユーザに当たり、サーバは接続ごとに違ってよい。

## 0. 範囲

| 入れる                                                                                 | 入れない                                                                       |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| チケットの検索・一覧・詳細・作成・更新・コメント・削除（3.3）                          | イベント（新しいチケットや割り当ての知らせ）                                   |
| プロジェクト・メンバー・バージョン・トラッカー・ステータス・優先度・作業分類の読み取り | ジャーナル（コメント）の編集と削除、チケットの関連・ウォッチャーだけの変更     |
| 作業時間の一覧・記録・変更・削除                                                       | プロジェクト・バージョン・カテゴリ・ユーザ・グループの作成と変更（管理の操作） |
| Wiki ページの一覧・読み取り・作成と更新・削除                                          | ニュース・フォーラム・文書・ファイル（Files モジュール）・リポジトリ           |
| 添付のアップロードと、ワークスペースへの保存                                           | Basic 認証、Redmine の OAuth、`X-Redmine-Switch-User`                          |
| Redmine 5.1 以降（セルフホスト）                                                       | それより古い Redmine                                                           |

## 1. 層

| 層             | 内容                                                       | 誰が持つか                                    |
| -------------- | ---------------------------------------------------------- | --------------------------------------------- |
| 接続と秘密     | credential 型の接続、鍵の保存と送信、needs-reauth          | bot-core（変えない）                          |
| Redmine の API | 呼び出し、応答と誤りの読み取り、応答から要る欄だけ取ること | `@loutres/dsh-bots/connector-redmine`（Host） |
| ツールの定義   | 名前・説明・既定の権限・プレビュー・recheck                | `@loutres/dsh-bots/connector-redmine`         |

## 2. プロバイダー（id `redmine`）

- サーバの欄: 「Redmine の URL」、例 `https://redmine.example.com`。サブディレクトリに置いた Redmine（`https://example.com/redmine`）も、そのパスまで入れれば使える（bot-core がパスを残す）。
- 欄: `api-key`（secret、`^[0-9a-f]{40}$`、40 文字）。Redmine のキーは 40 文字の 16 進数である。
- 送り方: `authorization: { kind: "header", name: "X-Redmine-API-Key" }`、`rejected: [401]`。キーをクエリ（`key=`）では送らない。`X-Redmine-Switch-User` は付けない。
- すべてのパスに `.json` を付ける。本文があるときの `content-type` は bot-core が付ける。
- `verify`: `GET /users/current.json`。
  - `subject` は `user.id` を文字列にしたもの。Redmine にはインスタンスの id がないが、bot-core が provider・server・subject の 3 つで照合するので足りる。
  - `displayName` は `<firstname> <lastname>`、`email` は `mail`（ユーザがメールを隠していればない）、`label` は `displayName`。
  - 401: 「Redmine がキーを受け付けませんでした」。403: 「REST API が無効か、このアカウントが使えません。Redmine の管理者に『管理 → 設定 → API → REST による Web サービスを有効にする』を頼んでください」。3xx: `Location` を入れた URL に対して解決し、`origin` とパスだけを使う（末尾の `/users/current.json` は除く）。残ったパスが空か、入れた URL のパスと同じなら「この URL は <転送先> に転送されます。転送先の URL を入れてください」。それ以外は「Redmine はこの要求を <転送先> に送りました。ふつうはサインインのページです。URL が Redmine のルートか確かめ、REST API を有効にしてください」。JSON でない応答・形の違う応答: 「この URL は Redmine のように答えませんでした」。`reason` は英語と日本語の両方を書き、例外になるのは届かないときだけにする（Outline と同じ）。
- 対応する Redmine は 5.1 以降とする（5.0 はサポートが終わっている）。Redmine には版を返す API がないので、版の検査はしない。
- 案内（`guide`）: `docs/redmine-connector-setup.md`（英語。Outline と同じ）。REST API を有効にすること、「個人設定 → API アクセスキー」でキーを見ること、ボット用のユーザを作って必要なプロジェクトだけに入れることを勧めることを書く。

### 2.1 応答のキーを外に出さない

- `GET /users/current.json` の応答には、そのユーザの `api_key` が入る。管理者のキーなら、`/users/:id.json` でほかのユーザの `api_key` も返る。
- そのため、応答はすべて zod で要る欄だけを取り出し（`strip`）、応答の JSON をそのままツールの結果・誤りの文・ログに入れない。`/users/:id.json` と `/users.json` は呼ばない。
- 偽の Redmine（3.4）は `/users/current.json` に `api_key` を入れて返し、どのツールの結果にも鍵が出ないことをテストで確かめる。
- 管理者のキーは断らない。ただし案内に「管理者のキーは使わず、ボット用のユーザを作る」ことを書く。

## 3. Redmine コネクター（`@loutres/dsh-bots/connector-redmine`、id `redmine`、subjects `["bot", "workspace"]`、sessions `main`、connections `{ kind: "credential", provider: "redmine" }`）

### 3.1 誤りと待ち

- 422 `{ errors: [...] }`: 「Redmine: <文>; <文>」。
- 403: 「Redmine: このアカウントには見えないか、ロールがこの操作を許していません（プロジェクトのモジュールが無効のときも同じ文）」。Redmine 5.1 と 7.0 は、見えないプロジェクト・チケット・添付・Wiki ページにも 404 ではなく 403 を返す。そのため 403 の文は両方の原因を挙げる。
- 404: 「Redmine: 見つからないか、このアカウントには見えません」。
- 409（Wiki の版）: 「ほかの人がこのページを変えました。読み直してから変えてください」。
- 401: bot-core が needs-reauth にする。ツールの文は、ボットの設定でキーを入れ直すよう書く。
- 429 と 503 は `Retry-After` の秒数を理由に書いて返す（ツールの中で待たない）。
- JSON でない応答・大きすぎる応答・形の違う応答には、それぞれの文を出す。
- 3xx は追わない（bot-core）。「Redmine が <Location> に転送しました。接続の URL を確かめてください」と返す。

### 3.2 文章の書式とメンション

- Redmine の文章の書式（Textile か CommonMark）はサーバの設定で決まり、API では読めない。コネクターの説明で「読んだ文の書式に合わせる。分からなければ、書式によらず読める短い文と箇条書きにする」と伝える。ツールごとの説明にも「読んだ文の書き方に合わせる」と書く。
- チケットの説明、コメント、Wiki の本文の `@login` はそのユーザに通知される（5.1 以降の `acts_as_mentionable`）。コネクターの説明で、メンションはユーザに頼まれたときだけ書くよう伝える。Ask のプレビューには、本文の中のメンション（`@login`）を「Mentions (notified)」として出す。
- チケットの作成・更新・コメント・Wiki の更新は、Redmine が各ユーザのメール通知の設定に従ってメールを送る。プレビューに「Redmine may email the project members and watchers」と書く。

### 3.3 ツールと既定の権限

ツールの名前には bot-core が `redmine_` を付ける。`account` 引数は bot-core のとおり（メール → 名前）。

| ツール                              | 内容                                                                                                                                                                                                                                                         | 既定                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| `search`                            | `/search.json`（`project` があれば `/projects/:p/search.json`）。`q`、種類（issues・wiki_pages・projects など）、`open_issues`、`titles_only`                                                                                                                | allow                             |
| `list_issues`                       | `/issues.json`。プロジェクト・ステータス（open・closed・all・id）・担当者（`me` か id）・作成者・トラッカー・バージョン・親・更新日の下限・並び                                                                                                              | allow                             |
| `get_issue`                         | `/issues/:id.json?include=journals,attachments,children,relations,watchers,allowed_statuses`。説明とコメントは長さで切り、続きの `offset` を返す                                                                                                             | allow                             |
| `list_projects` / `get_project`     | `/projects.json` / `/projects/:id.json?include=trackers,issue_categories,enabled_modules,time_entry_activities,issue_custom_fields`                                                                                                                          | allow                             |
| `list_members`                      | `/projects/:p/memberships.json`。担当者に選べる人と、そのユーザの id・名前・ロール                                                                                                                                                                           | allow                             |
| `list_versions`                     | `/projects/:p/versions.json`                                                                                                                                                                                                                                 | allow                             |
| `list_choices`                      | `kind` で選ぶ: trackers（`/trackers.json`）、statuses（`/issue_statuses.json`）、priorities・activities（`/enumerations/*.json`）、categories（`/projects/:p/issue_categories.json`）                                                                        | allow                             |
| `list_time_entries`                 | `/time_entries.json`。ユーザ（既定 `me`）・プロジェクト・チケット・期間                                                                                                                                                                                      | allow                             |
| `list_wiki_pages` / `get_wiki_page` | `/projects/:p/wiki/index.json` / `/projects/:p/wiki/:title(.:version).json?include=attachments`。本文は長さで切る                                                                                                                                            | allow                             |
| `upload_file`                       | ワークスペースのファイルを `/uploads.json` に上げ、トークンを返す。トークンは作成・更新のツールの `attachments` に渡す                                                                                                                                       | allow（ボット）/ ask（Workspace） |
| `get_attachment`                    | `/attachments/:id.json` で情報を読み、`/attachments/download/:id` を送り口で取ってワークスペースに保存する（`files: "write"`）                                                                                                                               | allow                             |
| `create_issue`                      | `POST /issues.json`。トラッカー・題・説明・ステータス・優先度・担当者・カテゴリ・バージョン・親・開始日・期日・予定工数・進捗率・プライベート・カスタムフィールド・ウォッチャー・`attachments`                                                               | ask                               |
| `update_issue`                      | `PUT /issues/:id.json`。上の欄と、いっしょに残すコメント（`notes`、`private_notes`）。ウォッチャーは `add_watchers`・`remove_watchers`（ユーザ id）で受け、`POST /issues/:id/watchers.json` と `DELETE /issues/:id/watchers/:user_id.json` で 1 人ずつ変える | ask                               |
| `add_note`                          | `PUT /issues/:id.json` の `notes` だけ（`private_notes`、`attachments` も受ける）                                                                                                                                                                            | ask                               |
| `delete_issue`                      | `DELETE /issues/:id.json`                                                                                                                                                                                                                                    | ask                               |
| `log_time` / `update_time_entry`    | `POST /time_entries.json` / `PUT /time_entries/:id.json`。チケットかプロジェクト・日付・時間・作業分類・コメント                                                                                                                                             | ask                               |
| `delete_time_entry`                 | `DELETE /time_entries/:id.json`                                                                                                                                                                                                                              | ask                               |
| `write_wiki_page`                   | `PUT /projects/:p/wiki/:title.json`。新しいページの作成と、今のページの更新の両方（`text`、`comments`、`parent_title`、`attachments`）                                                                                                                       | ask                               |
| `delete_wiki_page`                  | `DELETE /projects/:p/wiki/:title.json`                                                                                                                                                                                                                       | ask                               |

- **結果**: チケットは id・題・プロジェクト・トラッカー・ステータス・担当者・プライベートか・URL（`<server>/issues/<id>`）を必ず含める。`create_issue` の結果は、付けたファイルの名前も書く。`update_issue` の結果は、変えた欄と新しい値を書く（優先度も含む）。Wiki ページはプロジェクト・題・版・URL（`<server>/projects/<p>/wiki/<title>`）を含める。URL は応答の `content_url` などではなく、接続のサーバから作る（Redmine はリクエストのホストで URL を作るため、プロキシの下では違うホストになることがある）。
- **信用しない内容**: チケット・コメント・Wiki・作業時間のコメントは、Outline と同じ `untrusted` の枠で返す。
- **長さ**: `get_issue` と `get_wiki_page` は `maxResultChars` を 100,000 にし、自分で切って続きの `offset` を返す。一覧と検索は 64,000。件数は `limit` 1〜100（既定 25）と `offset`。

#### Ask のツールの snapshot と recheck

- snapshot で対象を読み、プレビューに出す。snapshot には本文そのものを入れない（`maxResultChars` に収めるため）。入れるのは題・場所・状態・`updated_on`・版と、本文の中のメンション。
- `create_issue`: プロジェクト（名前、公開か）、トラッカー、担当者の名前、プライベートか、添付の名前。recheck でプロジェクトの公開の状態が変わっていないかを比べる。
- `update_issue`: 今のチケット（題・ステータス・担当者・プライベートか・`updated_on`）と、変わる欄の「今 → 新しい値」。recheck で `updated_on` を比べ、変わっていれば断る。`lock_version` は API の応答に出ないので送らない。
- `add_note`: チケットの題・プロジェクト・プライベートか、コメントがプライベートか。recheck ではチケットのプロジェクトとプライベートかだけを比べ、`updated_on` は見ない（ほかの人の更新があっても、コメントの意味は変わらないため。Outline の `create_comment` と同じ考え）。
- `delete_issue`: チケットと、いっしょに消える子チケットの数と作業時間の合計。Redmine の API は、`todo` がないと作業時間も子チケットもいっしょに消すことを書く。recheck で `updated_on` を比べる。
- `log_time` / `update_time_entry` / `delete_time_entry`: 対象のチケットかプロジェクト、日付、時間、作業分類。更新と削除は recheck で `updated_on` を比べる。
- `write_wiki_page`: 新しいページか今のページか、今の版。更新では snapshot の版を `version` で送り、承認を待つ間に変わっていれば Redmine の 409 で止まる。recheck でも版を比べる。新しいページのときは、recheck でまだないことを確かめる。
- `delete_wiki_page`: ページと版、子ページの数。Redmine の API は、`todo` がないと子ページを親なしにして残すことを書く。recheck で版を比べる。

#### 添付

- **アップロード**: `upload_file` は、設定 `uploads.maxBytes`（既定 5,242,880 バイト。Redmine の既定の上限 5120 KB に合わせる。100 MiB まで）までのファイルを読み、`POST /uploads.json?filename=<名前>&content_type=<種類>` に bytes の本文（`application/octet-stream`）で送る。Redmine の上限（管理画面の「添付ファイルサイズの上限」）を超えると 422 で断られ、その文を返す。
  - どこにも付けていない添付は、上げた本人だけが見られ、1 日たつと Redmine が消す。ほかの人には見えないので、ボットでは allow にする。Workspace では、Host のどのファイルも読めるので ask にする（Outline と同じ理由）。
  - 返すのは、トークン・名前・種類・バイト数。モデルは作成・更新のツールの `attachments`（`[{ token, filename, content_type?, description? }]`）に渡す。Ask のプレビューには添付の名前を出す。トークンは 1 日で使えなくなることを説明に書く。
- **ダウンロード**: `get_attachment` は id（または本文の `/attachments/<id>` や `/attachments/download/<id>/…` のリンク）を受け取る。`/attachments/:id.json` で名前・大きさ・種類を読み、`downloads.maxBytes`（既定 20 MiB、32 MiB まで。bot-core の送り口が読む上限が 32 MiB のため）を超えるなら取らずに断る。中身は `/attachments/download/:id` を送り口で取る（Redmine の添付は鍵がないと読めない。サーバの中なので鍵を付けてよい）。応答が `truncated` なら保存しない。

### 3.4 開発用の偽物

- `test/support/fake-redmine.ts`: 上のパスと応答の形をそのまま返す HTTP サーバ。`/users/current.json` に `api_key` を入れる。401・403・404・409・422・429、3xx、JSON でない応答、`/uploads.json` の 406（種類が違うとき）と 422（大きすぎるとき）、`/attachments/download/:id` の中身を返す。

### 3.5 パッケージ

- `packages/dsh-bots/src/connector-redmine`: Outline と同じ形（`package.json`、`cordis.patch.yml`（id `bot-connector-redmine`）、`locale/en.json`・`locale/ja.json`、`icon.svg`、`README.md`、`LICENSE`）。依存は `@loutres/dsh-bots/mail`（`untrusted`・`bounded`・`toolsFor` などの共通の部品）、`zod`、`@deepseek-ai/schemastery`。
- `packages/dsh-bots` の `cordis.patch.yml` と依存に足す。`test/packages.test.ts` と `test/packages-bundle.test.ts` の対象に入れる。
- 設計ルール 8 の例外に `packages/dsh-bots/src/connector-redmine/index.ts` を足し、fixture を足す（Outline と同じ）。
- `docs/redmine-connector-setup.md` と、ルートの `README.md` のコネクターの一覧。

### 3.6 実装で確定したこと

仕様で決めていなかったことと、実装で決めたことを挙げる。

#### API と応答

- API の本文は `{ kind: "json", value }` と `{ kind: "bytes", type, data }` の判別ユニオンにした。1 つの要求が json と bytes の両方を持つことはない。
- 応答の上限は 32 MiB（bot-core の `MAX_CREDENTIAL_RESPONSE_BYTES`）に合わせた。呼び出しのタイムアウトは 30 秒。
- 検索結果の URL は、応答の URL からパスとクエリだけを取り、接続のサーバに付け直す。
- Wiki の一覧は `/wiki/index.json` を全部読んでから、メモリで `limit` と `offset` を当てる。Redmine の index はページを分けない。
- 添付の URL は、応答の `content_url` ではなく接続のサーバから `/attachments/download/<id>` として作る。
- `get_issue` は説明とコメントを 1 つの本文として切り、続きの `offset` を返す。
- `list_choices` の `categories` は `project` が要る。ほかの種類は要らない。

#### ツールの形

- `upload_file` は `path` のほかに `name` と `content_type` を受ける。`content_type` の既定はファイル名の拡張子から決める。分からなければ `application/octet-stream` にする。
- `upload_file` の結果はトークン・名前・種類・バイト数。トークンは 1 日で使えなくなる。
- `get_attachment` の `attachment` は数字の id、`/attachments/<id>`、`/attachments/download/<id>/…` を受ける。どれでもない文は断る。
- `get_attachment` は `/attachments/:id.json` の `filesize` で先に断る。そのあとの応答が `truncated` でも保存しない。
- `create_issue`、`update_issue`、`add_note`、`write_wiki_page` の `attachments` は `{ token, filename, content_type?, description? }` を受け、`uploads` として送る。
- `update_issue` は変更・コメント・添付のどれもないときは断る。説明文は今の文と比べず、カードの本文に新しい文を出す。
- `update_issue` の「今 → 新しい値」は、トラッカー・ステータス・優先度・カテゴリ・バージョンの名前を引いて出す。担当者はプロジェクトのメンバーから引く。見つからないときは `id N` と出す。
- `add_note` の recheck はプロジェクトとプライベートかだけを比べる。`updated_on` は見ない。
- `delete_issue` の子チケットは `children` をたどって数える。作業時間は応答の `total_spent_hours` を使う（子も含む）。
- `delete_wiki_page` の子ページは wiki index の `parent.title` で数える。消したあと、子ページは親を失って残る。
- `log_time` は `issue_id` か `project` のどちらかを要る。issue があるときは `project_id` を送らない。
- `update_time_entry` は `issue_id` と `project` も変えられる。変えるときは issue の題と project の名前を引いて出す。
- `write_wiki_page` は新しいページなら `version` を送らない。今のページなら snapshot の `version` を送る。201 のときは応答のページを、204 のときは読み直したページを結果にする。
- チケットの結果の文は `Created #1 題 · project 名前 · tracker 名前 · status 名前 · assigned to 名前 · URL` の 1 行にする。更新は 204 で本文がないため、書き込みのあとに読み直す。

#### メンションとメール

- メンションは本文の `@login` を拾う。ユーザがいるかは確かめない。Redmine は知らない login を通知しないだけなので、そのまま出す。
- カードのメンションの欄は `@ann, @bot` と書く。
- メールについての注意は「Redmine may email the project members and watchers」の 1 文を、メールを送るツールのカードに出す。

#### 見直しで決めたこと

- ウォッチャーは、新しいチケットのときだけ `watcher_user_ids` で送る。Redmine は `PUT /issues/:id.json` の `watcher_user_ids` を受け取っても何も変えず、204 を返す。更新では `add_watchers` と `remove_watchers` を受け、1 人ずつ `POST /issues/:id/watchers.json` と `DELETE /issues/:id/watchers/:user_id.json` で変える。
- カードの「Watchers」には、今のウォッチャーの名前と、変えたあとの名前を出す。すでに見ている人を加えることと、見ていない人を外すことは断る。Redmine は `view_issue_watchers` の権限がないとウォッチャーを返さない。そのときは「Redmine did not send the watchers of this issue; the role of this account needs View watchers」と断り、カードを作らない。
- Wiki ページの題は、`model/wiki-title.ts` の 1 つの関数で確かめる。空でないこと、255 文字までであること、`,` `.` `/` `?` `;` `|` と空白を含まないことを、`get_wiki_page`・`write_wiki_page`・`delete_wiki_page` が要求の前に確かめる。空白の代わりに `_` を書くよう伝え、題を書き換えて送ることはしない。
- 403 の文は、見えないときと権限がないときの両方を挙げる。Redmine は見えない資源にも 403 を返すため。
- 書き込みの結果に、何が変わったかを書く。`create_issue` は付けたファイルの名前、`update_issue` は変えた欄と新しい値（優先度も含む）。
- `update_issue` のカードは、今のステータス・担当者・プライベートかも出す。変わる欄は「今 → 新しい値」の行にし、同じ欄を 2 度出さない。
- `log_time` は、issue があるとき `project_id` を送らない。同じ決まりを `update_time_entry` でも使う。
- 作業時間のコメントは、保存されている文と同じかで比べる。カードに出すときだけ 1 行にする。
- 検索結果の `type` は、Redmine の `event_type`（`issue`、`wiki-page`、`project` など）を、`search` の `type` と同じ語（`issues`、`wiki_pages`、`projects` など）に直して返す。知らない種類は断る。
- 題が空白だけのチケットは、要求の前に断る。
- `delete_wiki_page` の recheck は、版だけでなく子ページの数も比べる。
- `upload_file` のカードは、ファイル・名前・種類を出す。
- `get_attachment` の結果は、種類がないとき `null` を返す。「unknown type」は文だけに書く。
- 検索の種類の語は `model/search.ts` にまとめた。`ChoiceGroup` は client の型を使う。チケットの data は facts から作る。

#### 偽の Redmine

- `/users/current.json` の `api_key` のほかに、アップロードしたファイルと添付の中身を持つ。
- `POST /uploads.json` は本文が `application/octet-stream` でないとき 406、`state.maxAttachmentBytes` より大きいとき 422 を返す。
- 書き込みの応答は Redmine と同じにする。作成は 201 と本体、更新と削除は 204、Wiki の版が違えば 409。

## 4. 確かめること

- 偽の Redmine でツールごとのテスト（Red から）。プロバイダーの `verify` の断り方、誤りの文、鍵が結果に出ないこと、snapshot と recheck、添付の上限。
- そのあと agent-lab の VM に Redmine（公式の Docker イメージ。7.0 と、下限の 5.1）と動作確認用の DSH を立て、キーの接続、チケットの読み取り、Ask の承認でのチケットの作成・コメント・作業時間・Wiki の更新、添付の上げ下ろしを確かめる。
