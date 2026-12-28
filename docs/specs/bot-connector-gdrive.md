# Google Drive コネクター 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 実装した（2026-12-08、ブランチ `feat/gdrive`）。本物の Google アカウントでの確認（7 章の最後、8 章の 4）はまだしていない。

## 目的

- ボットが、オーナーの Google アカウントの Google Drive で資料を探し、読み、必要なら変えられるようにする。
- 読む操作と、オーナーだけが見られるファイルへの操作は自由にする。ほかの人が見られるファイルへの操作・共有の設定・ゴミ箱は、オーナーが許可してから行う。
- Gmail・Google Calendar と同じ Google アカウントの接続を使う。今つないでいるアカウントは、サインインし直して Drive を許可すれば使える。

## ユーザと決めたこと（2026-12-08）

- 操作の範囲は読み書き（スコープは `https://www.googleapis.com/auth/drive`）。
- 承認の線引き:
  - 許可なしで行う: 検索、一覧、読み取り、ファイルへの保存、オーナーだけが見られるファイルの作成・アップロード・変更。
  - 先に確認する: 共有の設定（人の追加、リンクの公開、権限の変更と削除）、ほかの人も見られるファイルの上書き・移動・名前の変更、ゴミ箱に入れる・戻す。
  - 作らない: 完全な削除。
- Google ドキュメント・スプレッドシート・スライドは、書き出して読むだけにする（Docs API や Sheets API での部分的な編集は後で足す）。
- 今回は、Google ドキュメント・スプレッドシート・スライドの中身を変えない（2026-12-08 の 2 回目の確認で決めた）。新しく作ること、名前の変更、移動、共有、ゴミ箱はする。
- 使い手（subjects）はボットと Workspace の両方。
- イベント（共有された、コメントが付いた など）は範囲に入れない。
- 共有ドライブの扱いは任された。対応する（2.3）。
- 主な使い道: 特定の資料を読む、資料を探す、必要に応じて資料を変える。

## 0. 範囲

| 入れる                                                                                    | 入れない                                                           |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| マイドライブ・共有アイテム・共有ドライブの検索、一覧、メタデータ、中身の読み取り          | イベント（`changes.watch`、コメントの通知）                        |
| ファイルへの保存（Google の形式は書き出して保存）                                         | Docs API・Sheets API・Slides API での部分的な編集                  |
| フォルダの作成、Markdown からの Google ドキュメントの作成、ファイルのアップロード、コピー | 完全な削除、ゴミ箱を空にする                                       |
| Google の形式でないファイルの中身の置き換え、名前の変更、移動                             | Google ドキュメント・スプレッドシート・スライドの中身の変更（3.5） |
|                                                                                           | オーナーの移転                                                     |
| ゴミ箱に入れる・戻す                                                                      | コメント・変更履歴（revisions）の読み書き                          |
| 共有の一覧・追加・変更・削除                                                              | 共有ドライブの作成・設定の変更                                     |
|                                                                                           | ショートカットの作成                                               |

## 1. 置き場所と層

| 層                | 内容                                                                                                                                 | 置き場所                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| コネクターの定義  | id `gdrive`、名前 `Google Drive`、説明、subjects、sessions、scopes                                                                   | `packages/dsh-bots/src/connector-google/host/connectors.ts` の `driveConnector` |
| スコープ          | `DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive"]`                                                                           | `src/host/scopes.ts`                                                            |
| API の口          | `@googleapis/drive`（v3）と `@googleapis/sheets`（v4、読むだけ）を `GoogleApis` に足す。アップロードは resumable を自分で送る（4.3） | `src/host/google.ts`、`src/host/drive/`                                         |
| 見える範囲の判定  | ファイルが「オーナーだけ」か「ほかの人も」かを決める純粋な関数                                                                       | `src/host/drive/visibility.ts`                                                  |
| 読み取りの変換    | Google の形式ごとの書き出し方、テキストとして読める MIME の判定                                                                      | `src/host/drive/formats.ts`                                                     |
| ツール            | 名前・説明・既定の権限・プレビュー・snapshot・recheck                                                                                | `src/host/drive/tools/*.ts`                                                     |
| 開発用の偽 Google | Drive v3 と Sheets v4 の、ツールが使う範囲                                                                                           | `dev/fake-google/server.js`                                                     |

- 新しいパッケージは作らない。Google の接続（`google` プロバイダー）を Gmail・Calendar と共有するため。
- `GoogleEndpoints` に `driveRoot`（`https://www.googleapis.com/`）と `sheetsRoot`（`https://sheets.googleapis.com/`）を足す。`developmentEndpoints` ではどちらも偽 Google の origin にする。
- `sessions` は `"working"`（Calendar と同じ）。資料を読んで手を動かすのは作業のセッションのため。

## 2. 見える範囲

### 2.1 「オーナーだけが見られる」の判定

次の 3 つをすべて満たすファイルとフォルダを「オーナーだけ（private）」とし、それ以外を「ほかの人も（shared）」とする。

- `ownedByMe === true`
- `shared === false`（Drive は、ほかの人や「リンクを知っている全員」に権限があるか、共有されたフォルダから権限を受け継ぐと `true` にする）
- `driveId` が無い（共有ドライブのものは、そのドライブのメンバー全員が見られる）

- 判定に要る項目（`ownedByMe`、`shared`、`driveId`）が応答に無いときは shared とする。わからないものを private とは扱わない。
- マイドライブの最上位（`root`）は private のフォルダとして扱う。

### 2.2 ツールでの使い方

Outline の `update_draft` と同じ形にする（`bot-connector-outline.md` 3 章）。

- private 向けの allow のツールは、`execute` の中で対象を読み、private でなければ何も変えずに断る。断る文では、ask の同じ操作のツールを使うよう伝える（recheck は承認のあとにしか動かないため）。
- ask のツールは `snapshot` で対象のメタデータ（名前、場所、オーナー、見える範囲、`version`）を取り、`recheck` で `version` が変わっていたら断る。
- `get_file` と一覧の結果には `visibility: "private" | "shared"` を出す。モデルがどちらのツールを使うかを選べるようにするため。

### 2.3 共有ドライブ

- すべての呼び出しで `supportsAllDrives: true` を送る。検索は `corpora` を引数で選べるようにし、`allDrives` のときは `includeItemsFromAllDrives: true` を送る。
- 共有ドライブのものは 2.1 で必ず shared になる。共有ドライブの中でファイルを作ることは、作成の allow のツールではできず、`move_file`（ask）で移す。
- `list_drives` で共有ドライブの id と名前を返す。

## 3. ツール

ツール名は `gdrive_<name>`。すべてに `account` 引数（bot-core が足す）が付く。外から来た文字（ファイル名、中身、オーナー名）は `untrusted` / `oneLine` で包んで返す。

### 3.1 読む（allow、`readOnly: true`）

| name               | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search`           | `text`（全文、`fullText contains`）、`name`（名前の一部）、`kind`（`document` / `spreadsheet` / `presentation` / `pdf` / `folder` / `file`）、`folder_id`、`modified_after`、`owned_by_me`、`query`（Drive の検索式。ほかの条件と `and` でつなぐ）、`corpora`（`user` / `allDrives`、既定 `allDrives`）、`limit`（既定 20、最大 100）、`page_token`。ゴミ箱のものは `trashed` を渡したときだけ。1 行ずつ id・名前・種類・更新日時・オーナー・見える範囲を返す |
| `list_folder`      | `folder_id`（既定 `root`、共有ドライブの id も可）の子を返す。`limit`、`page_token`                                                                                                                                                                                                                                                                                                                                                                           |
| `get_file`         | メタデータ: id、名前、MIME、大きさ、作成・更新日時、オーナー、最後に変えた人、場所（親をたどったパス、最大 10 段。親が分からない共有ファイルは `/Shared with me/<名前>`）、見える範囲、`capabilities`（変えられるか・共有できるか）、`version`、`webViewLink`、共有の一覧（`permissions`。見られないときは省く）                                                                                                                                              |
| `read_file`        | 中身を文字で返す（3.4）。`offset`（文字の位置）と `max_chars`（既定 20000、最大 100000）。続きがあるときは次の `offset` を返す。親が分からない共有ファイルも読める                                                                                                                                                                                                                                                                                            |
| `read_spreadsheet` | スプレッドシートのシートの一覧と、`sheet`（名前）・`range`（A1 形式）の値を CSV で返す。Sheets API の `spreadsheets.get` と `values.get`（`FORMATTED_VALUE`）だけを使い、書かない                                                                                                                                                                                                                                                                             |
| `list_drives`      | 共有ドライブの id と名前                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `list_permissions` | ファイルの共有の一覧（id、種類、相手、役割）。`get_file` よりも多く出すとき用                                                                                                                                                                                                                                                                                                                                                                                 |

### 3.2 ファイルに保存する（allow、`files: "write"`）

| name        | 内容                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save_file` | `file_id` を `path` に保存する。Google の形式は `format` で書き出す（ドキュメント: `pdf` / `docx` / `md` / `txt` / `odt` / `html`、スプレッドシート: `xlsx` / `pdf` / `csv`（最初のシート）/ `ods`、スライド: `pptx` / `pdf` / `txt` / `odp`）。それ以外のファイルはそのまま保存し、`format` を断る。上限は設定の `maxDownloadBytes`。親が分からない共有ファイルも保存できる |

### 3.3 書く

| name                  | 既定の権限                  | 内容                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_folder`       | allow                       | `name`、`folder_id`（既定 `root`）。親が private でなければ断り、作ってから `move_file` で移すよう返す                                                                                                                                                                                                                                                                  |
| `create_document`     | allow                       | `name`、`markdown`、`folder_id`。Markdown を取り込んで Google ドキュメントを作る（`text/markdown` → `application/vnd.google-apps.document`）。親は private のみ                                                                                                                                                                                                         |
| `upload_file`         | bot: allow / workspace: ask | 環境の `path` のファイルをアップロードする。`name`、`folder_id`、`convert`（Google の形式に変える。`.md` → ドキュメント、`.csv`・`.xlsx` → スプレッドシート、`.docx` → ドキュメント、`.pptx` → スライド）。親は private のみ。上限は `maxUploadBytes`。Workspace で ask にするのは、Outline の `upload_attachment` と同じく、セッションのマシンのファイルを外に出すため |
| `copy_file`           | allow                       | `file_id` を `folder_id`（private のみ）にコピーする。`name`                                                                                                                                                                                                                                                                                                            |
| `update_private_file` | allow                       | private のファイルの中身を置き換える、または名前を変える。中身は環境の `path` のファイルで置き換える。対象が Google の形式（`application/vnd.google-apps.*`）なら、中身は変えずに断る（3.5）。名前の変更はどの形式でもできる                                                                                                                                            |
| `move_private_file`   | allow                       | private のファイルを private のフォルダに移す。親が分からないファイルは断る                                                                                                                                                                                                                                                                                             |
| `update_file`         | ask                         | shared のファイルで `update_private_file` と同じことをする                                                                                                                                                                                                                                                                                                              |
| `move_file`           | ask                         | どこからどこへでも移す。共有ドライブへの移動もこれ。親が分からないファイルは断る                                                                                                                                                                                                                                                                                        |
| `trash_file`          | ask                         | ゴミ箱に入れる                                                                                                                                                                                                                                                                                                                                                          |
| `untrash_file`        | ask                         | ゴミ箱から戻す                                                                                                                                                                                                                                                                                                                                                          |
| `share_file`          | ask                         | 共有を足す。`type`（`user` / `group` / `domain` / `anyone`）、`email_address` か `domain`、`role`（`reader` / `commenter` / `writer`。`owner` と `organizer` は断る）、`notify`（Google がメールを送るか。必須）、`message`                                                                                                                                             |
| `update_permission`   | ask                         | 共有の役割を変える（`owner` と `organizer` は断る）                                                                                                                                                                                                                                                                                                                     |
| `remove_permission`   | ask                         | 共有を消す。オーナー自身の権限は断る                                                                                                                                                                                                                                                                                                                                    |

- ask のツールの preview には、ファイル名、場所、オーナー、見える範囲、操作の中身（新しい名前・移す先・相手と役割・`notify`）を出す。中身を置き換えるときは、置き換えに使うファイルのパスと大きさを fields に出す。
- `share_file` で `type: "anyone"` のときは、題に「リンクを知っている全員が見られるようにしますか」と出す。

### 3.4 `read_file` の読み方

| ファイル                                                                                                                    | 読み方                                                  |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Google ドキュメント                                                                                                         | `files.export`（`text/markdown`）                       |
| Google スライド                                                                                                             | `files.export`（`text/plain`）                          |
| Google スプレッドシート                                                                                                     | 読まずに `read_spreadsheet` を使うよう返す              |
| Google 図形描画、フォームなど                                                                                               | 読めないと返す                                          |
| `text/*`、`application/json`、`application/xml`、`application/x-yaml`、`application/javascript` など（`formats.ts` の一覧） | `files.get`（`alt: "media"`）を UTF-8 として読む        |
| PDF、Office の形式、画像、そのほか                                                                                          | 読まずに `save_file` で保存して環境の道具で読むよう返す |

- 読む量は `maxDownloadBytes` まで。超えたら読まずに断る（`size` が無い Google の形式は、書き出しの応答が上限を超えたら止める）。
- 中身は外から来た信用できないデータとして `untrusted` で包む。

### 3.5 Google の形式の中身を変えない理由

- Drive API で Google ドキュメントの中身を変えるには、`files.update` で全体を取り込み直すしかない。書式の一部、コメントの位置、提案が失われることがある。スプレッドシートとスライドでは、別のシートや数式・レイアウトも失われる。
- そのため今回は、Google の形式の中身を変えるツールを作らない。`update_private_file` と `update_file` は、Google の形式のファイルに中身を渡されたら断り、Google の形式の中身は変えられないと返す。
- 中身の変更は、後の段で Docs API・Sheets API・Slides API の部分的な編集として足す。

## 4. 設定と制限

### 4.1 設定（`Config`）

```ts
interface Config {
  development: { googleOrigin: string }
  drive: { maxDownloadBytes: number; maxUploadBytes: number }
}
```

- 既定はどちらも 50 MiB。0 以下と 1 GiB を超える値は断る。

### 4.2 誤り

- `GoogleApiError` の status ごとに文を分ける: 404（ないか、このアカウントでは見られない）、403（権限が無い。`reason` が `insufficientPermissions` / `insufficientFilePermissions` ならそう書く）、`storageQuotaExceeded`（容量が足りない）、429・`rateLimitExceeded`（少し待つ）。
- Drive API が有効でないプロジェクト（403 `accessNotConfigured`）は、設定手順のどこで有効にするかを書く。Sheets API も同じ。

### 4.3 アップロード

- `upload_file`・`update_*` の `path` の中身は、`uploadType=resumable` で送る（開始の POST で `Location` をもらい、PUT で中身を送る）。大きさに関わらずこの 1 つの道だけを使う。
- `create_document` の Markdown は小さいので `uploadType=multipart` で送る。上限は 5 MiB で、超えたら断る。

## 5. 接続とサインイン

- `driveConnector` の `connections` は `{ kind: "oauth", provider: "google", scopes: [...DRIVE_SCOPES] }`。
- サインインの画面で許可するものを選ぶ欄に Google Drive が出ることを確かめる（bot-core が connections の provider でまとめて出している前提。違ったら実装の前に報告する）。
- すでにつないだアカウントに Drive のスコープが無いときの表示と、もう一度サインインする導線も、Gmail・Calendar と同じ bot-core の仕組みで出ることを確かめる。

## 6. 文書の更新

- `docs/google-connector-setup.md`: Google Drive API と Google Sheets API を有効にする手順、スコープ `drive`、Drive の承認の線引きを足す。題を「Gmail・Google カレンダー・Google ドライブ」にする。
- `docs/google-oauth-pages/`（日本語と英語）: 使うデータに Google ドライブのファイルを足す。
- `packages/dsh-bots/rows/connector-google/README.md`、`package.json` の `description` と `keywords`、ルートの `README.md`。
- `docs/specs/bot-connectors.md` と `workspace-connectors.md` の、コネクターの一覧。

## 7. テスト

- `visibility.ts` と `formats.ts` は表で網羅する単体テスト。
- ツールは偽 Google（`dev/fake-google/server.js`）を相手にした結合テスト（今の `test/tools.test.ts` と同じ形）。偽 Google に、Drive v3 の `files`（list・get・create・update・copy・export、media、multipart と resumable のアップロード）、`permissions`、`drives`、Sheets v4 の `spreadsheets.get` と `values.get` を足す。
- 必ず確かめること: private のツールが shared を断ること（共有された・他人の・共有ドライブの・判定の項目が無い、の 4 つ）、ask のツールの recheck が `version` の変化で止まること、`save_file` が Workspace で `writeFile` の無いときに出ないこと、`owner` の役割を断ること、`update_*` が Google の形式のファイルの中身を変えずに断ること。
- 最後に agent-lab の VM に動作確認用の DSH を立て、本物の Google アカウントで読み・作成・アップロード・共有を確かめる（Markdown の取り込みは偽 Google では確かめられないため）。

## 8. 進め方

1. この仕様の確認。
2. worktree `dsh-bots-wt/gdrive`（`feat/gdrive`）で、subagent が TDD で実装する（判定と変換 → 偽 Google → 読むツール → 書くツール → 共有 → 文書）。
3. `pnpm build`・`pnpm typecheck`・`pnpm lint`・`pnpm test` が通ったら squash して main に rebase する。
4. VM での動作確認。
