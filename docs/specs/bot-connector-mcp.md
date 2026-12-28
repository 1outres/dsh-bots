# MCP コネクター 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 設計段階。`feat/connector-mcp` で入れる。

## 目的

- オーナーが、任意の MCP サーバを dsh-bots の設定から足し、ボットと Workspace のコネクターとして使えるようにする。
- 足したサーバは、ほかのコネクターと同じ仕組み（有効化、権限 Allow / Ask / Disallow、承認、通知、アカウントの割り当て）に乗る。新しい権限の仕組みは作らない。

## ユーザと決めたこと（2026-12-09）

- 接続の方式は Streamable HTTP と stdio の両方。stdio のサーバはボットの VM の中で動かす（Host では任意のコマンドを動かさない）。
- 認証は「なし」「固定のヘッダ」「MCP の OAuth」の 3 つ。
- サーバの定義は Host 全体で 1 つ。アカウントは接続（bot-connectors.md 10.1）として持ち、ボットや Workspace ごとに割り当てる。同じサーバをボットごとに違うアカウントで使える。
- 既定の権限は、サーバを足すときにツールごとに人が決める。初めに選ばれている値は、`readOnlyHint: true` なら Allow、それ以外は Ask。ほかの補完はしない。
- 足したときの `tools/list` を保存して固定する。サーバのツールが変わったら、そのサーバは使えなくなり、人が新しい一覧を受け入れるまで待つ。
- 呼べるセッション（`main` / `working` / `bot`）は、サーバごとに人が選ぶ。初めに選ばれている値は `main`。
- stdio のサーバでは、秘密（アカウントごとの環境変数）が VM に入ってよい。画面でそのことを説明しない。
- MCP のうち使うのはツールだけ。resources、prompts、sampling、elicitation、roots は入れない。

## 0. 範囲

| 入れる                                                                     | 入れない                                                                           |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Streamable HTTP（MCP 2025-03-26 以降）                                     | 古い HTTP+SSE 方式（2024-11-05）                                                   |
| stdio（ボットの VM の中）                                                  | Host で動く stdio、Workspace での stdio                                            |
| 認証なし、固定のヘッダ、MCP の OAuth（発見、動的なクライアント登録、PKCE） | Client ID Metadata Documents（DSH が外から見える HTTPS の URL を持つとは限らない） |
| ツール（`tools/list`、`tools/call`、取り消し）                             | resources、prompts、sampling、elicitation、roots、ログ、補完、タスク               |
| ツール一覧の固定と、変わったときの受け入れ                                 | ツール一覧への自動の追従                                                           |
| テキスト・画像・構造化した結果                                             | 音声をモデルに渡すこと                                                             |

## 1. 層

| 層                               | 内容                                                                                      | 誰が持つか                                                            |
| -------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| MCP の通信                       | JSON-RPC、初期化、stdio と Streamable HTTP の送り方、受け取ったものの検査、スキーマの変換 | bot-core の `@loutres/dsh-bot-core/mcp`（ブラウザのコネクターも使う） |
| サーバの定義                     | 保存、下書きから使えるまでの流れ、ツール一覧の固定、OAuth の発見とクライアント登録        | `@loutres/dsh-bots/connector-mcp`（Host）                             |
| コネクターとプロバイダーの登録   | 定義から `registerConnector` / `registerConnectionProvider` を作り、変わったら登録し直す  | `@loutres/dsh-bots/connector-mcp`                                     |
| 権限・承認・接続・秘密・準備状態 | 今までどおり                                                                              | bot-core（9 章の追加だけ）                                            |
| 画面と Remote                    | dsh-bots の設定の「MCP サーバ」、Remote `botMcpServers`                                   | bot-core（VM host と同じ形。実装は `registerMcpServers` で受け取る）  |

## 2. サーバの定義

### 2.1 項目

```ts
interface McpServerDefinition {
  id: string // コネクターの id とツール名の接頭辞。2.2
  name: string // 画面とモデルに見せる名前。1〜64 文字
  transport:
    | { kind: "http"; url: string } // https、または http（人の同意つき。credential と同じ）
    | {
        kind: "stdio"
        command: string
        args: string[]
        cwd?: string
        env: Record<string, string> // すべてのボットで同じ値
        accountEnv: string[] // アカウントごとに入れる環境変数の名前。3.4
        setup?: string
      } // 準備で VM で走らせるシェルの文。5.2
  auth:
    | { kind: "none" }
    | { kind: "header"; header: { kind: "bearer" } | { kind: "header"; name: string } }
    | { kind: "oauth"; scopes: string[] } // 3.3
  sessions: "main" | "working" | "bot"
  tools: McpPinnedTool[] // 固定したツール一覧。下書きでは空
  state: "draft" | "active" | "changed" // 2.3
}
interface McpPinnedTool {
  mcpName: string // サーバの上でのツール名
  name: string | undefined // コネクターのツール名（接頭辞なし）。使えないツールは undefined
  description: string
  inputSchema: JsonObject // サーバのもの（変換前）
  annotations: JsonObject | undefined
  permission: "allow" | "ask" | "disallow" | undefined // 使えないツールは undefined
  unusable?: string // 使えない理由（英語）。4.1、4.2
}
```

- `stdio` のサーバは `subjects: ["bot"]`、`http` のサーバは `subjects: ["bot", "workspace"]`。
- `header` と `oauth` は `http` だけで選べる。`stdio` の秘密は `accountEnv` で渡す（3.4）。

### 2.2 id

- `^[a-z][a-z0-9_]*$`、24 文字まで。`connector` と、このリポジトリのコネクターの id（`desktop`、`browser`、`gmail`、`gcal`、`gdrive`、`outline`、`proton`、`redmine`）は、入っていなくても使えない。登録中のほかのコネクターと同じ id も使えない。
- id は足したあと変えられない。ボットの設定と権限の記録が id に付くため。

### 2.3 状態

- `draft`（下書き）: 定義は保存され、プロバイダーは登録されているので、アカウントを足せる。コネクターは登録しない（ボットに見えない）。
- 「ツールを読み込む」で、サーバから `tools/list` を読む。読み込みに使うものは方式と認証で決まる:
  - `http` で認証なし: Host から直接。
  - `header` / `oauth`: 人が選んだアカウント。アカウントが無ければ、先にアカウントを足すよう出す。
  - `stdio`: 人が選んだボットの VM（その VM が ready のとき）。`accountEnv` があれば、アカウントを 1 つ選ぶ。準備（5.2 の `setup`）も走らせてから読む。選べるアカウントは、コネクターを登録しているかで決まる:
    - 登録していない（`draft`）: そのサーバのプロバイダーのアカウントのうち、`services` にそのサーバの id を含むものすべて。ボットへの割り当ては要らない。割り当ての画面はコネクターを登録したあとにしか無く、登録するにはツールを固定する必要があり、固定するにはツールを読む必要があるため、割り当てを求めると先に進めない。
    - 登録している（`active` と `changed`）: 人が選んだボットに割り当てたアカウントだけ。
- 読み込んだ一覧から、ツールごとの名前（4.1）、使えるか（4.2）、初めに選ばれている権限を出す。人が権限を見て「保存」したら `active` になり、コネクターを登録する。
- `active` のあと、サーバのツールが変わったことに気づいたら `changed`（6 章）。コネクターの登録は外さないが、どのツールも呼べない。
- 名前と `sessions` は、いつでも変えられる。コネクターを登録し直す。
- `transport` と `auth` を変えると `draft` に戻る（固定した一覧と権限は、読み込み直したときに名前で引き継ぐ）。プロバイダーは、`transport` の全項目（URL、command、args、env など）を含む印で見分け、`transport` を変えたら登録し直す。`auth` を変えると、そのサーバのアカウントはすべて消す（確認を挟む）。新しい `auth` の発見と保存に成功してからアカウントを消す。失敗したときは何も消さない。
- 削除: 確認を挟む。コネクターとプロバイダーの登録を外し、アカウント、ボットと Workspace の設定、権限の記録、承認待ちの action を消す（9 章の `forgetConnector`）。同じ id で足し直したとき、古い設定が残らないようにするため。

### 2.4 保存

- storage domain `dsh_bot_mcp` v1、表 `servers`（キーは id）。書き込みは `host/store.ts` だけ（設計ルールを足す）。
- 定義を変える操作（足す、変える、発見、クライアントの登録、削除、ツールの読み込みと固定、既定の権限、ツールの一覧の変化）は、1 つずつ順に行う。読み取り、検査、登録、保存をひとまとまりにして、登録している内容と保存した内容がずれないようにする。
- 定義に秘密は無い。秘密はアカウントの側（bot-core の `ctx.credentials`）にだけある。OAuth のクライアント secret も bot-core の保存（`OAuthClients`）に置く。
- Host が起動したとき、`active` と `changed` の定義からコネクターを、すべての定義からプロバイダーを登録する。

## 3. 接続（アカウント）

### 3.1 共通

- プロバイダーの id は `mcp-<id の _ を - にしたもの>`。サーバごとに 1 つ。
- MCP には、相手が誰かを返す決まった口が無い。そのため、どの方式でもアカウントは人が名前を付けて見分ける（9 章の `identity: "named"`）。同じトークンを 2 回入れれば 2 つのアカウントになる。
- ツールはほかのコネクターと同じく、引数 `account` で接続を選ぶ（bot-core が足す）。

### 3.2 固定のヘッダ（`auth.kind = "header"`）

- bot-core の credential 型のプロバイダー。サーバの URL は定義のものに固定し、人には入れさせない（9 章の固定のサーバ）。
- 欄は `token`（secret、4096 文字まで、空白なし）1 つ。送り方は定義の `header`（`bearer` か、名前を決めたヘッダ）。`rejected: [401]`。
- `verify`: `initialize` → `notifications/initialized` → セッションを閉じる。401 は「サーバがトークンを受け付けませんでした」。403 は「サーバがこのトークンを断りました（権限が足りないかもしれません）」。届かない、MCP のように答えない、などは理由を英語と日本語で返す。

### 3.3 MCP の OAuth（`auth.kind = "oauth"`）

MCP の認可の仕様（2025-06-18 以降）に従う。

- **発見**（定義を保存したときと、画面の「認可サーバを読み直す」で行う）:
  1. 認証なしで `initialize` を送る。401 の `WWW-Authenticate` に `resource_metadata` があればその URL を、無ければ `/.well-known/oauth-protected-resource`（パスつき → ルートの順）を読む（RFC 9728）。
  2. `resource` がサーバの URL と合わなければ断る。`authorization_servers` の最初の 1 つを使う。
  3. 認可サーバのメタデータを読む（RFC 8414 の `/.well-known/oauth-authorization-server`、次に OpenID Connect の `/.well-known/openid-configuration`。どちらもパスの扱いは MCP の仕様の順）。
  4. `code_challenge_methods_supported` に `S256` が無ければ断る（PKCE が使えない）。
  5. スコープは、定義の `scopes`、無ければ `WWW-Authenticate` の `scope`、無ければ保護されたリソースのメタデータの `scopes_supported`、それも無ければ指定しない。
- **クライアント**:
  - 認可サーバに `registration_endpoint` があれば、動的に登録する（RFC 7591。`redirect_uris` は bot-core のコールバック、`token_endpoint_auth_method` はサーバが返したもの）。得た client id / secret は bot-core の保存に置く。画面には、まだ登録していないときは「登録」、登録しているときは「登録し直す」を出す。
  - 登録し直すと新しいクライアントができ、前のクライアントに出したトークンは使えなくなる。そのため画面は先に確かめる（赤い確認。「このサーバのアカウントは、もう一度サインインが必要になります」）。登録し直したあとは、bot-core がそのプロバイダーの有効なアカウントをすべて `needs-reauth` にする（理由は英語と日本語）。アカウントはすぐ「サインインし直す」を出す。初めての登録では、アカウントを変えない。
  - 無ければ、人が client id / secret を入れる（今の Google と同じ欄）。どちらになるかは発見の結果で決まり、画面に出す。
- **トークン**: 認可の要求とトークンの要求（コード交換と更新）の両方に `resource=<サーバの URL>` を付ける（RFC 8707。9 章）。更新は bot-core の今の仕組み（接続ごとに 1 本ずつ、`invalid_grant` で needs-reauth）。
- **呼び出しで 401**: 一度だけトークンを更新して送り直す。それでも 401 なら needs-reauth にして、ツールのエラーで「アカウントにサインインし直してください」と返す。403 の `insufficient_scope` は、ツールのエラーで要るスコープを伝える（スコープを足してのサインインはしない）。

### 3.4 stdio のアカウント（`accountEnv`）

- `accountEnv` があるサーバは、bot-core の新しい secret 型のプロバイダー（9 章）を持つ。欄は `accountEnv` の名前ごとに 1 つ（secret、8192 文字まで）。
- `verify` は無い（stdio のサーバは VM でしか確かめられないため）。確かめるのは、そのアカウントでの最初の呼び出しのとき。
- 値は、そのアカウントのサーバのプロセスを VM で起動するときの環境変数として渡す。argv には入れない。環境変数に入れることは、秘密が VM に入るものとして決めている（設計ルール 61・64・88 の例外。コネクターのパッケージの `host/stdio.ts` だけ）。
- 値は bot-core の中でも、コネクターの中でも `SecretBytes` のまま持つ。環境変数の文字列は、`host/stdio.ts` が `environment.spawn` の直前に `use()` の中で作り、`spawn` が環境をコピーしたあとにバイトを消す。
- 値がサーバの出力に出ても、problem、ツールの結果、エラー、ログ、snapshot に載せない。サーバの stderr の最後の部分、起動の失敗、`tools/list` と `tools/call` の結果とエラーから、アカウントの値と同じ文字列を `[redacted]` に置き換えてから使う。
### 実装で決めたこと

- 欄のキーには `accountEnv` の名前をそのまま使う。使える文字は英字・数字・`_` で、先頭は英字か `_`。64 文字まで。
- `secret` のプロバイダーは `identity: "named"` が必須。名前が無いとアカウントを見分けられないため。
- 値は `ctx.credentials` にテキストで保存する。`CredentialField` の `maxLength` は 8192 文字まで。保存と読み出しは `credential-records.ts` と同じ形で、書くときだけ `SecretBytes` を文字列にし、読むときは `SecretBytes` にする。
- `open()` には `SecretBytes` のまま渡す。入力された値が `SecretBytes` になる場所は、`secret-signin.ts` を設計ルール 88 に足した。
- 接続を閉じるとき（`release`）に、渡した `SecretBytes` を消す。- 切断では保存した値を消すだけで、外に取り消す先は無い。そのため `revoked: true` を返す。
- 接続の記録は `dsh_bot_connections` の version 4 にした（version 1〜3 と互換）。

## 4. コネクター

- id、名前、`sessions`、`subjects` は定義から。説明は「MCP server <url または command>」（英語）。
- `connections`: `header` → credential、`oauth` → oauth、`accountEnv` のある stdio → secret。それ以外は持たない。
- `stdio` のものは `preparation`（5.2）と `attachment`（プロセスの置き場）を持つ。`http` のものは持たない。

### 4.1 ツールの名前

- コネクターのツール名は、サーバのツール名を小文字にし、`[a-z0-9_]` 以外の文字を `_` にしたもの。先頭が英字でなければ `t_` を付ける。
- 次のツールは使えない（`unusable` に理由を残し、画面に出す。コネクターには載せない）:
  - 同じ名前になるツールが 2 つ以上ある（どれも使えない）。
  - `<id>_<名前>` が 64 文字を超える。
  - bot-core が足すツール名（`<id>_accounts`、`<id>_events_list`、`<id>_events_ack`）と同じになる。
- モデルに見せる説明は、サーバの説明に、名前を変えたときだけ「(MCP tool "<元の名前>")」を足したもの。

### 4.2 引数のスキーマ

- `inputSchema` は DSH のツールの JSON Schema のサブセットに変換する（ブラウザのコネクターの `schema.ts` を bot-core の `mcp` に移す）。制約を緩めるだけで、足さない（サーバが自分のスキーマで検査する）。
- 変換できないキーワードがあるツールは使えない（理由にキーワードの場所を書く）。ブラウザのコネクターは今までどおり例外にする（版を上げたときに目に入るように）。

### 4.3 権限と目印

- 既定の権限は、固定した一覧の `permission`（人が決めたもの）。1 つの値で、ボットと Workspace に同じく効く。
- `readOnly` は `annotations.readOnlyHint === true` のとき。
- `exclusive` は付けない（MCP は並行の呼び出しを許す）。
- `maxResultChars` は既定（32 000）。

### 4.4 プレビュー

- 汎用の形: 題は「<元のツール名>」。サーバの名前（コネクターの名前）は題に入れない。承認のカード（ボットの「アクション」パネル、Discord・Matrix のカード、Workspace の承認の題）は、コネクターの名前を自分で別に出すため、題に入れると 2 回出る。欄は引数のトップレベルのキーごとの値（文字列はそのまま、ほかは JSON）。`account` があれば先頭に出す。`snapshot` と `recheck` は持たない。

### 4.5 結果

- `isError: true` はツールのエラー（テキストの内容をそのまま）。
- `content`:
  - `text`: 結果のテキストに並べる。
  - `image`: `run.caller.images.admit` に渡し、結果の `images` に入れる。モデルが画像を受けられないとき（`ok: false`）と、承認後の実行（caller が無い）では、「画像 (<mediaType>) をモデルに渡せませんでした: <理由>」をテキストに入れる。
  - `audio`: 「音声 (<mediaType>、<バイト数>) は渡していません」。
  - `resource_link`: URI、名前、説明をテキストで。
  - `resource`（埋め込み）: `text` ならその本文を、`blob` なら「<mimeType>、<バイト数> は渡していません」。
- `structuredContent` は結果の `data`。
- 受け取ったものは信用しない入力として形を検査し、合わなければツールのエラーにする（中身を結果に流さない）。

### 4.6 取り消し

- ツールの `signal` が abort したら `notifications/cancelled` を送り、呼び出しを終える。

## 5. 実行

### 5.1 Streamable HTTP

- Host から送る。`POST`、`Accept: application/json, text/event-stream`、`MCP-Protocol-Version`（交渉した版）、`Mcp-Session-Id`（サーバが返したとき）。
- 応答が JSON ならそれを、SSE なら、要求の id への応答が来るまで読む。SSE の途中の通知のうち、`notifications/tools/list_changed` は 6 章、ほかは捨てる。サーバからの要求（sampling、elicitation、roots など）には `-32601` を返す。`GET` の待ち受けは開かない。
- SSE の応答は、本文を最後まで読んでから解析する。応答を閉じないサーバでは、読み終わらないので、下の 120 秒で時間切れになる。このときのエラーは `McpResponseError` ではなく、時間切れのエラーになる。
- 認証の付け方: `header` は bot-core の `CredentialHttp`（秘密はコネクターに渡らない）、`oauth` は `OAuthAccess.token()`、`none` は付けない。どれも同じ送り方の口にする。
- MCP のセッションは「使い手（ボット / Workspace）× アカウント」ごとに 1 つ、コネクターのパッケージが持つ。10 分使わなければ `DELETE` で閉じる。404 が返ったら（セッションが切れた）、初期化し直して同じ要求を 1 回だけ送り直す（サーバは切れたセッションの要求を処理しないので、送り直してよい）。
- 1 回の呼び出しの待ち時間は 120 秒まで（`CredentialHttp` の上限に合わせる）。超えたら取り消しを送り、ツールのエラーにする。応答の大きさは 32 MiB まで。
- 初期化で交渉する版は、このパッケージが知っている版（2025-03-26 以降）だけ。サーバが知らない版を返したら断る。

### 5.2 stdio（ボットの VM）

- **準備**（`preparation.prepare`）:
  1. `setup` があれば、VM で `bash -lc <setup>` を bot ユーザで走らせる（15 分まで。bot は passwordless sudo なので、要れば `sudo` を書く）。終了コードが 0 でなければ失敗（stderr の最後の 4 KiB を理由に入れる）。準備は VM の世代や設定が変わるたびに走るので、`setup` は何度走っても同じ結果になるように書く必要がある。
  2. サーバを起動し、`initialize` → `tools/list` を読み、固定した一覧と比べる（6 章）。比べたら閉じる。`accountEnv` があるサーバは、そのボットに割り当てたアカウントの最初の 1 つで起動する。割り当てが無ければ準備状態は `unavailable`（cause `accounts`）。
- **起動**: `environment.spawn`（bot ユーザ、`cwd`、`env` に定義の `env` とアカウントの値）。argv は `command` と `args`（シェルを通さない）。
- **常駐リソース**（`attachment`）: アカウントごとにプロセスを 1 つ持つ置き場。最初の呼び出しで起動し、以後は使い回す。プロセスが終わったら、次の呼び出しで起動し直し、その最初の結果の先頭に「サーバを起動し直した。前の呼び出しは繰り返していない」と書く。
- 行の長さは 48 MiB まで（ブラウザのコネクターと同じ）。stderr は最後の 64 KiB を持ち、起動に失敗したときの理由に入れる（アカウントの値は `[redacted]` に置き換える）。

### 実装で決めたこと

- 定義の大きさの上限: command は 1024 文字、args は 256 個・合計 64 KiB、cwd は 4096 文字、env は 64 個（値は 8192 文字）、`accountEnv` は 32 個、setup は 64 KiB。
- `setup` の stdout は 64 KiB まで読み、失敗の理由には stderr の最後の 4 KiB を入れる。
- 準備では、`accountEnv` があるとき、そのボットに割り当てた使えるアカウントの最初の 1 つを使う。
- 常駐リソースはアカウントごとにプロセスを 1 つ持ち、コネクターが ready でなくなったとき（無効化、設定変更、環境の世代変化）や登録解除で閉じる。終わったプロセスは次の呼び出しで起動し直し、その最初の結果の先頭に英語の注意書きを付ける。
- アカウントの値（`SecretBytes`）は、サーバのプロセスを起動するまで開いたままにする。準備、`loadTools` の `bot`、呼び出しのどれも、プロセスを起動したあとで接続を閉じ（`release`）、値を消す。起動の前に失敗したときも閉じる。
- `loadTools` の `bot` は、そのボットの環境が ready で、`accountEnv` があるときは `connectionId` を選んだときだけ動く。登録していない（`draft`）サーバでは、そのサーバのプロバイダーのアカウントで `services` にそのサーバの id を含むものを受け付け、登録している（`active` と `changed`）サーバでは、そのボットに割り当てたアカウントだけを受け付ける（2.3）。

## 6. ツール一覧が変わったとき

- 気づく時機: stdio の準備のとき、HTTP のセッションを初期化したとき（`tools/list` を読む）、`notifications/tools/list_changed` を受け取ったとき（そのあと `tools/list` を読む）。
- 比べるもの: ツールの名前、説明、`inputSchema`、`annotations`（ブラウザのコネクターと同じ）。使えないツール（4.1）は比べない。使えないツールを 1 つ含むだけでは、`changed` にしない。
- 違ったら、定義を `changed` にする。
  - stdio: 準備は `failed`（「MCP サーバのツールが変わりました。dsh-bots の設定で確かめてください」）。
  - HTTP: そのサーバのどのツールも、同じ文のエラーで断る。
- 定義が `changed` のあいだ、そのサーバの呼び出しはすべて、ほかの確かめより先に、6 章の同じ文で断る。消えたツールの呼び出しも「unknown tool」にしない。コネクターを登録し直す前でも、変わったことに気づいたセッション（HTTP）と常駐リソース（stdio）は、そのあとの呼び出しを同じ文で断る。
- 画面の「変更を確かめる」で、新しい一覧と前の一覧の違い（足された、消えた、変わったツール）を出す。足されたツールは、2.3 と同じく初めの値を選んだ状態で権限を決める。保存すると `active` に戻り、コネクターを登録し直す（ボットごとの権限の上書きは、名前が残るツールについては残る）。
- 承認待ちの action のうち、消えたツールのものは、今の bot-core の決まりどおり期限まで待って失敗する。

## 7. 画面

dsh-bots の設定に節「MCP サーバ」を足す（`registerMcpServers` があるときだけ）。

- 一覧: 「MCP サーバ」グループ。1 サーバ 1 行（名前、`meta` に URL か command、状態の `StatusPill`: 下書き / 使える / 変わった、chevron）。最後に「+ MCP サーバを足す」の行。
- 足す: 詳細ページ。欄は id、名前、方式（`Segmented` HTTP / stdio）、方式ごとの欄（HTTP: URL。stdio: command、args（1 行に 1 つの block）、cwd、env（`NAME=value` を 1 行に 1 つ）、アカウントごとの環境変数の名前（1 行に 1 つ）、setup（block のテキスト））、認証（HTTP だけ。`Segmented` なし / ヘッダ / OAuth。ヘッダならヘッダの種類と名前、OAuth ならスコープ（1 行に 1 つの block。任意。空なら 3.3 の順で決める））、呼べるセッション（`Select`、各値の意味を `meta` に）。「下書きを保存」で `draft` になり、サーバのページに移る。
- サーバのページ:
  - 上のグループ: 名前、呼べるセッション（即時保存）、方式と認証（値。変えるときは「変える…」で足すときと同じ欄を開き、確認を挟む）。
  - OAuth のとき「認可サーバ」グループ: 認可サーバの URL と行のボタン「読み直す」（`discover`）。クライアントは、動的に登録するサーバでは「クライアント」の行（`StatusPill` 登録済み / 未登録と行のボタン。未登録なら「登録」、登録済みなら「登録し直す」で、押すと先に赤い確認を出す（3.3）。`registerClient` に画面の origin を渡す）、登録できないサーバでは「アカウント」節の Google と同じ行（Redirect URI とコピー、Client ID、Client secret）。発見と登録の失敗はこのグループに出す。
  - 「アカウント」グループ: ボットの設定と同じアカウントの行と「+ アカウントを足す」（割り当てはここではしない）。OAuth のサーバでも、ボットが無くても足せる（名前を聞いてからサインインに移る。下書きのサーバでも、プロバイダーが宣言したサービスで認可を始める）。動的に登録するサーバは、まだ登録していなくても足せる（サインインの始めに Host が登録する）。認証なしで `accountEnv` も無いときは出さない。
  - 「ツール」グループ: `draft` では読み込みの行（要るときはアカウントかボットの `Select`）。行とボタンの文言は、まだ読み込んでいないときは「ツールを読み込む」、一度読み込んだあとは「読み込み直す」。読み込んだら 1 ツール 1 行（コネクターのツール名、`meta` に元の名前、`Segmented` で権限。使えないツールは `danger` の `meta` に理由を出し、権限は選べない）。下に「保存」。`active` では、同じ行で既定の権限を変えられる（即時保存）。`changed` では 6 章の違いの一覧と「保存」。
  - 最後に「削除…」（赤い文字の行。確認を挟む）。
- ナビの点: `changed` のサーバがあれば `warning`。
- ボットの設定と Workspace の設定は変えない。`active` のサーバは、ほかのコネクターと同じく「オフ」の欄に並び、そこで有効にし、アカウントを割り当てる。
- 文言は ui-design.md の決まりに従う（説明の文は出さない）。

## 8. Remote `botMcpServers`

- 型は bot-core の `shared/mcp-servers.ts`。呼べるのはオーナー（principal `owner`）だけ。
- `watch()` → `McpServersSnapshot`（stream。定義、状態、OAuth の発見の結果、使えないツールの理由、変わったときの違い）。失敗の理由（`problem`）は、Host が失敗の種類（401、403、届かない、MCP のように答えない、知らない版、一覧を返さない、アカウントが使えない、発見や登録の失敗）から英語と日本語の文にして渡す。`problem.topic` は何についての失敗か（`connector`: コネクターの登録、`authorization`: 発見とクライアントの登録、`tools`: ツールの読み込み）で、画面はこれで出すグループを決める。`discover`、`registerClient`、`loadTools` は、サーバが見つかったあとの失敗（入力の誤りも含む）をすべて、このサーバの `problem` にしてから断る。画面はそのエラーを重ねて出さず、`problem` に任せる。
- `create(draft)`、`update(id, change)`、`deleteServer(id)`、`discover(id)`（OAuth の読み直し）、`registerClient(id, origin)`（コールバックの URI を画面の origin から作るため、origin を渡す）、`loadTools(id, source)`（`source` は `{ kind: "host" }`、`{ kind: "account", connectionId }`、`{ kind: "bot", botId, connectionId? }`）、`pin(id, permissions)`（読み込んだ一覧を固定して `active` にする）、`setDefaultPermission(id, mcpName, permission)`（ツールは `pin` と同じくサーバの上でのツール名で指す）。
- 入力はすべて Host で検査する（信用しない入力）。アカウントの追加・再サインイン・削除は、今の `botConnections` を使う。

## 9. bot-core の変更

- `@loutres/dsh-bot-core/mcp`（新しい export）: JSON-RPC と MCP の型の検査、クライアント（初期化、`tools/list`、`tools/call`、ping、取り消し）、stdio の送り方（`BotEnvironmentProcess` の上）、Streamable HTTP の送り方（送る口を受け取る）、スキーマの変換。ブラウザのコネクターの `src/host/mcp/` と `src/host/schema.ts` をここへ移し、ブラウザはこれを使う。
- `registerMcpServers(backend)`: VM host の `registerEnvironment` と同じ形で、画面と Remote の中身を受け取る。
- `forgetConnector(id)`: そのコネクターの、ボットと Workspace の設定・権限・承認待ちの action・接続を消す。登録中のコネクターには使えない（先に登録を外す）。
- プロバイダーの追加:
  - `identity: "named"`（OAuth・credential・secret の 3 つ）: サインインのとき人がアカウントの名前を入れる（必須）。`subject` は接続の id にする。同じアカウントかどうかの照合はしない（サインインし直すときは、どの接続かを `connectionId` で決める）。`identify` / `verify` の `account` は要らない。
  - OAuth の `BotConnectionOAuth.tokenParameters`（コード交換と更新の両方に付ける欄。MCP は `resource`）。
  - OAuth の `client: { kind: "configured" } | { kind: "registered"; register(redirectUri, signal) }`: `registered` は bot-core が `register` を呼んで得たものを保存し、dsh-bots の設定の「アカウント」には欄を出さない（MCP のサーバのページで扱う）。
  - credential の `server: CredentialServerRule | { kind: "fixed"; url: string }`: 固定なら、人にはサーバの欄を出さない。
  - credential / secret のプロバイダーの `services`: そのアカウントをどのコネクターに使うかを、コネクターを登録する前に宣言する（MCP は `[serverId]`）。bot-core は宣言されたコネクター id もサインインで受け付け、接続の `services` に保存する。こうすると、下書きのサーバーでもアカウントを足せる。
  - 新しい種類 `secret`: `fields`（secret だけ）と `open({ info, values }) → H`。`server`、`http`、`verify` は無い。値は `ctx.credentials` に 1 接続 1 レコード。
- 設計ルール: `dsh_bot_mcp` の `servers` に書けるのは `host/store.ts` だけ。

## 10. パッケージ

- `@loutres/dsh-bots/connector-mcp`（新しい、Host だけ）: 定義の保存、下書きから使えるまでの流れ、OAuth の発見とクライアント登録、定義からのコネクターとプロバイダーの登録、`registerMcpServers` の中身。`@loutres/dsh-bots` の束に足す。
- `@loutres/dsh-bot-core`: 9 章と、画面（`client/mcp-servers/`）。
- `@loutres/dsh-bots/connector-browser`: MCP クライアントを bot-core のものに替える（振る舞いは変えない）。

## 11. テスト

- 偽の MCP サーバ（`dev/fake-mcp`）: Streamable HTTP（JSON と SSE の両方、セッションの切れ、`list_changed`、401 / 403）と stdio。偽の認可サーバ（保護されたリソースのメタデータ、RFC 8414、動的な登録、PKCE、`resource` の検査）。
- bot-core: `mcp` のクライアントと送り方、`identity: "named"`、`tokenParameters`、`registered` のクライアント、固定のサーバ、`secret` 型、`forgetConnector`。
- コネクター: ツール名の変換と使えないツール、スキーマの変換、結果の変換、下書き → 固定 → 変わった → 受け入れ、HTTP のセッション、stdio の準備と常駐リソース、権限が既定のまま登録されないこと、秘密が結果・ログ・エラーの文に出ないこと。
- 動作確認: agent-lab の VM に確認用の DSH を立て、HTTP（認証なし・ヘッダ・OAuth）と stdio のサーバを足して、ボットから呼ぶ。

## 12. 段階

1. bot-core の `mcp` を作り、ブラウザのコネクターを移す（振る舞いは変えない）。
2. HTTP の認証なしとヘッダ、定義の保存、画面、Remote（`identity: "named"`、固定のサーバ、`forgetConnector` を含む）。
3. stdio（準備、常駐リソース、`secret` 型）。
4. OAuth（発見、動的な登録、`tokenParameters`、`registered` のクライアント）。
