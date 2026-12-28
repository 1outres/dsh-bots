# Outline コネクターと credential 型の接続 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 2 段目まで実装した（2.12、3.6）。bot-core の credential 型の接続（`feat/connector-outline` の 1 段目）→ `@loutres/dsh-bots/connector-outline`（2 段目）の順に入れる。
調査の記録: `dsh-bots-wt/_notes/core-credential-analysis.md`（bot-core の分かれ目の洗い出し）、`dsh-bots-wt/_notes/outline-api.md`（Outline v1.13.0 と main の API）。

## 目的

- ボットが、セルフホストの Outline（wiki）を読み書きできるようにする。読む操作と、ほかの人に見えない下書きの操作は自由にし、ほかの人に見える操作は Ask にする。
- Outline の接続は API キーで行う。1 つの接続が 1 つのサーバ（base URL）と 1 人のユーザに当たり、サーバは接続ごとに違ってよい。
- API キーで使うサービス（Notion、Linear、GitLab、Home Assistant など）を後から足せるよう、bot-core に **credential 型** の接続を足す。プロバイダーは入力欄と確かめ方を宣言するだけで、秘密の保存・送信・拒否のときの status は bot-core が受け持つ。

## 0. 範囲

| 入れる                                                                                                  | 入れない                                                                                                      |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| bot-core の credential 型の接続（2 章）                                                                 | OAuth の Outline 接続（Outline の OAuth プロバイダー機能）                                                    |
| 検索・閲覧・コレクション・下書き・文書の作成と編集・移動・アーカイブ・削除・復元・コメント・添付（3.3） | 共有リンク（`shares.*`）、メンバーの追加（`documents.add_user` など）、テンプレート、コレクションの作成と変更 |
| Outline v1.11.0 以降                                                                                    | それより古い Outline（3.1）                                                                                   |
|                                                                                                         | イベント（Outline の変化をボットに届けること）                                                                |
|                                                                                                         | 接続の秘密の漏れの見張り（2.8）                                                                               |

## 1. 層

| 層               | 内容                                                                                                                            | 誰が持つか                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 接続の型         | OAuth・managed・credential の 3 種類。credential は、プロバイダーが入力欄・鍵の付け方・確かめ方・口（access）の組み立てを決める | bot-core（`connector-contract.ts`）           |
| 秘密の保存と送信 | 秘密の記録、サーバに固定した HTTP の送り口、拒否されたときの needs-reauth                                                       | bot-core                                      |
| 入力の画面       | 宣言された欄から bot-core が描く汎用のフォーム                                                                                  | bot-core（client）                            |
| Outline の API   | 呼び出し、応答と誤りの読み取り、下書きの公開範囲の判定                                                                          | `@loutres/dsh-bots/connector-outline`（Host） |
| ツールの定義     | 名前・説明・既定の権限・プレビュー・recheck                                                                                     | `@loutres/dsh-bots/connector-outline`         |

## 2. bot-core: credential 型の接続

### 2.1 コントラクト（`connector-contract.ts`）

```ts
type BotConnectionProvider =
  | BotOAuthConnectionProvider
  | BotManagedConnectionProvider<unknown>
  | BotCredentialConnectionProvider<unknown>

interface BotCredentialConnectionProvider<H> extends BotConnectionProviderBase {
  readonly kind: "credential"
  readonly server: CredentialServerRule
  readonly fields: readonly CredentialField[]
  readonly http: CredentialHttpScheme
  verify(check: CredentialCheck, signal: AbortSignal): Promise<CredentialVerification>
  open(opened: CredentialOpened): H
}

interface CredentialServerRule {
  readonly label: ConnectorText
  readonly help?: ConnectorText
  readonly example: string
}

type CredentialField =
  | {
      readonly key: string
      readonly kind: "secret"
      readonly label: ConnectorText
      readonly help?: ConnectorText
      readonly pattern?: string
      readonly maxLength: number
    }
  | {
      readonly key: string
      readonly kind: "text"
      readonly label: ConnectorText
      readonly help?: ConnectorText
      readonly required: boolean
      readonly pattern?: string
      readonly maxLength: number
    }

interface CredentialHttpScheme {
  readonly secret: string
  readonly authorization:
    | { readonly kind: "bearer" }
    | { readonly kind: "header"; readonly name: string }
  readonly rejected: readonly number[]
}

interface CredentialCheck {
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly http: CredentialHttp
}

type CredentialVerification =
  | { readonly ok: true; readonly account: ConnectionAccount; readonly label?: string }
  | { readonly ok: false; readonly reason: ConnectorText }

interface CredentialOpened {
  readonly info: ConnectorConnectionInfo
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly http: CredentialHttp
}

interface CredentialHttp {
  request(request: CredentialRequest): Promise<CredentialResponse>
}

interface CredentialRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  readonly path: string
  readonly query?: Readonly<Record<string, string>>
  readonly headers?: Readonly<Record<string, string>>
  readonly body?:
    | { readonly kind: "json"; readonly value: ConnectorJson }
    | { readonly kind: "bytes"; readonly type: string; readonly data: Uint8Array }
  readonly maxResponseBytes: number
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

interface CredentialResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
  readonly truncated: boolean
}

type BotConnectorConnections =
  | { readonly kind: "oauth"; readonly provider: string; readonly scopes: readonly string[] }
  | { readonly kind: "managed"; readonly provider: string }
  | { readonly kind: "credential"; readonly provider: string }
```

- **サーバは bot-core が扱う**: サーバの URL は欄の 1 つではなく、すべての credential 型が持つ決まった欄にする。bot-core が形を検査してそろえ（2.3）、記録に残し、送り口をそのサーバに固定する。プロバイダーは文言（`label`・`help`・`example`）だけを決める。
- **欄**: `secret` の欄は必ず 1 つ以上で、すべて必須。`text` の欄は秘密ではない値（例: ワークスペースの名前）で、記録の `parameters` に残る。欄は 1〜8 個、キーは `[a-z][a-z0-9-]{0,31}` で重ならない。`maxLength` は 1〜4096。`pattern` は正規表現として読めること。`http.secret` は `secret` の欄のキーのどれか。
- **秘密はプロバイダーに渡さない**: `verify` と `open` が受け取るのは、鍵を付けて送る `CredentialHttp` だけ。鍵の文字列も `SecretBytes` もプロバイダーとツールのコードには来ない。managed 型の Proton は口に Bridge のパスワードを文字列で入れているが（`opening.ts`）、credential 型ではそれをしない。
- **送り口の決まり**（`host/connections/credential-http.ts`）:
  - `path` は `/` で始まる相対のパスだけ。`//`、`..` の区切り、`\\`、制御文字、`?` と `#` を含むものは断る（クエリは `query` で渡す）。サーバの URL のパスの後ろにつなぐ。
  - リダイレクトは追わない（`redirect: "manual"`）。3xx はそのまま返す。
  - `authorization` と `rejected` はプロバイダーの宣言どおりに付ける・判定する。`headers` に `authorization`、`cookie`、`host` と、宣言した鍵のヘッダー名があれば断る（大文字小文字を区別しない）。
  - 応答は `maxResponseBytes`（上限 32 MiB）まで読み、超えたら読むのをやめて `truncated: true` を返す。`timeoutMs` は 1〜120000。
  - 応答の status が `rejected` に入っていれば、bot-core が接続を `needs-reauth` にする（2.5）。応答はそのまま返し、ツールの誤りの文はプロバイダーが作る。
  - サーバ以外の送り先（例: S3 の署名つき URL）には鍵が要らないので、この送り口は使わない。プロバイダーが自分の fetch で送る。
- **確かめ方**: `verify` はサービスを 1 回か数回呼び、変わらないアカウントの id（`account.subject`）と、表示の名前・メールを返す。`label` は名前の初期値の提案。
- **登録時の検査**（`providers.ts` の `credentialProblem`）: 上の形・キー・長さ・`http.secret` の参照・`rejected` が 400〜599 の整数か・関数があるかを確かめ、合わなければ登録を断る。コネクターの `connections.kind` がプロバイダーの kind と合わないときは、今の managed と同じくコネクターを unavailable にして理由を出す。

### 2.2 保存

- `CONNECTIONS_DOMAIN` を version 3 にし、`compatibleVersions: [1, 2]` にする。version 2 の記録はそのまま正しい形なので書き直さない。`authority` に `{ kind: "credential", server, parameters }` を足す（`server` は 2.3 でそろえた URL で 2048 文字まで、`parameters` は `text` の欄の値）。スキーマのスナップショットを更新する（設計ルール 27）。`feat/proton-mail` の version 2 がまだ公開されていないうちに両方を main に入れるときは、1 回の version 上げにまとめるかをそのとき決める。
- 秘密は資格情報ストアの `bot-core/credential-<connectionId>` に、`secret-record.ts` の形 `{ version: 1, secrets: { <欄のキー>: string } }` で置く。OAuth の `bot-core/connection-<id>` とは分ける。DSH の資格情報ストアは JSON の値しか持てないので、記録の中では文字列になる（OAuth のクライアントシークレット、vaults と同じ扱い）。
- **アカウントの照合はサーバごと**: credential 型の接続は、provider・server・subject の 3 つで同じアカウントかを決める。`store.byAccount` に server を足し、2 つのサーバで subject が重なっても、片方がもう片方を上書きしないようにする。credential 型には削除待ち（`removals`）がない（サービスの側で消すものがないため）。
- **書く順番**: 新しい接続では、秘密の記録 → 送信元ポリシー（コネクターが senders を持つときだけ）→ 接続の記録の順に書く（`complete-signin.ts` の `keep`）。接続の記録が書けなかったら、秘密の記録を消してから誤りを返す。入れ直しでは、新しい秘密を書いてから記録を active にする。

### 2.3 サーバの URL の検査

`host/connections/credential-server.ts` が、入力をそろえた文字列にする。

- `new URL()` で読めて、scheme が `https:` か `http:` であること。
- `http:` のときは、依頼に `plainHttp: true`（キーが暗号化されずに送られることへの同意）が要る。ないときは「http の URL ではキーが暗号化されずに送られます。同意してから接続してください」と断る。`https:` のときに `plainHttp` があれば断る（形の誤り）。入れ直しでも、記録のサーバが http なら同意が要る（キーをもう一度送るため）。
- 画面: URL が `http://` で始まると、フォームに注意の文と同意のチェックを出し、チェックするまで接続のボタンを押せないようにする。http の接続の行には「暗号化なし」と出す。
- ユーザ名・パスワード・クエリ・フラグメントを持たないこと。
- 末尾の `/` を除く。パスはあってよい（プロキシの下に置いたサーバ）。ホスト名は URL がそろえた形（小文字、IDN は punycode）にする。
- 2048 文字まで。

### 2.4 接続の流れ（1 回の呼び出し）

- Remote `botConnections.connectCredential(request)` を足す。オーナーだけ。

  ```ts
  type CredentialConnectRequest =
    | { provider: string; services: readonly string[]; server: string; values: Record<string, string>; plainHttp?: true; label?: string; subject?: ConnectorSubject }
    | { provider: string; connectionId: string; values: Record<string, string>; plainHttp?: true; label?: string; subject?: ConnectorSubject }
  ```

- 鍵の確かめは 1 回のサービス呼び出しで終わるので、managed 型の試行（begin・submit・watchAttempt）は使わない。vaults の口座の追加と同じく、1 回の呼び出しで済ませる。
- 手順（`host/connections/credential-signin.ts`）:
  1. 依頼の形を検査する（`sign-in-request.ts` に credential を足す）。プロバイダーが credential 型か、services がそのプロバイダーのコネクターか、宣言したキーだけか、必須の欄があるか、長さと `pattern` に合うか。誤りの文には欄の英語の名前（`label.en`）だけを書き、値は書かない。
  2. サーバの URL をそろえる（2.3）。入れ直し（`connectionId`）ではサーバを受け取らず、記録にあるサーバを使う。サーバを変えたいときは、新しい接続として足す。
  3. 秘密の欄を `SecretBytes` にし、送り口を作って `verify` を呼ぶ（30 秒で打ち切る）。
  4. 入れ直しでは、`account.subject` が記録と同じかを確かめる。違えば何も書かずに断る。
  5. `complete-signin.ts` で記録する（2.2 の順番）。名前の初期値は「`verify` の `label` → メール → subject」に、サーバのホスト名をつけたもの（例: `Taro (wiki.example.com)`）。
  6. 最後に `SecretBytes` を wipe する。失敗したときも同じ。
- 失敗の理由は呼び出しの誤りとして返す。プロバイダーの例外の文はそのまま見せず warn に書き、表示は「<プロバイダー名> がキーを確かめられませんでした」にする（サービスの誤りの文に入力の値が混じることがあるため）。`verify` の `ok: false` の `reason` はそのまま見せる。

### 2.5 status

- 書くのは次の 2 つだけ。
  - 接続と入れ直しが済んだとき: `active`（`complete-signin.ts` の put）。
  - 送り口の応答が `rejected` に入っていたとき: `needs-reauth`。理由は「<プロバイダー名> がキーを受け付けませんでした（HTTP <status>）」。
- `verify` に渡す送り口は status を書かない。まだ記録がない新しい接続や、入れ直しで間違ったキーを入れたときに、401 で今の接続を needs-reauth にしないため。入れ直しの `verify` が 401 を受けたら、今の記録と status は変えずに断る。
- `store.setStatus` に「開いたときと同じ記録なら書く」という条件（`authorizedAt` が同じ）を足す。古いキーで動いていた実行が、入れ直したあとの新しい接続を needs-reauth にしないようにする。
- status の文: needs-reauth は「キーを入れ直す」。credential 型には revoked がない（bot-core にはキーが取り消されたかどうかが分からないため。401 は needs-reauth にする）。

### 2.6 開くとき（`host/connections/access.ts`）

- credential の枝を足す。記録がある・status が active・プロバイダーが登録されていて credential 型である、を確かめてから、秘密の記録を読み、`SecretBytes` にして送り口を作り、`provider.open()` で口 H を作る。
- 秘密は開くたびに読み、キャッシュしない。`release()` で `SecretBytes` を wipe する。送り口は release のあとに使われたら断る。
- ツール・snapshot・イベントのポーリング・送信済みの宛先の読み取りはすべて access.ts を通るので、4 つとも同じに動く。

### 2.7 切断

- `panel.disconnect` に credential の枝を足す（今は managed 以外を OAuth として扱っているので、型の網羅で書く）。
- 秘密の記録を消す → 接続の記録・割り当て・送信元ポリシーを消す、の順にする（秘密が消せなかったら止め、接続は見えたまま残してやり直せるようにする）。
- 返す値は `{ revoked: false, reason }` で、理由は「キーはまだ <プロバイダー名> にあります。<プロバイダー名> の設定で取り消してください」。確認の文も種類ごとに分ける（今の文は「アクセスは取り消され…」で、credential 型には合わない）。

### 2.8 漏れの見張り（今回は入れない）

- 漏れの見張り（`plugins/vault-guard.ts`）は vault の値の指紋しか知らず、指紋の記録（`dsh_bot_vaults` の `fingerprints`）はボットと vault の割り当てに結びついている。接続の秘密を足すには、vaults の domain の形を変えて version を上げる必要がある。
- credential 型では、鍵を付けるのは bot-core の送り口だけで、ツールのコードは鍵を持たない（2.1）。ツールの結果に鍵が入るのは、サービスが応答に鍵を書いて返すときだけになる。そのため今回は入れず、必要になったら vaults の domain の変更と合わせて別に設計する。

### 2.9 画面

- 全体の設定とボットの設定のアカウントの欄で、credential 型のプロバイダーには、bot-core が宣言から描く汎用のフォームを出す（サーバの URL、宣言した欄、名前、services）。秘密の欄は `SecretInput` を使う。前例は vaults の `VaultsSettings.tsx`。
  - bot-mail-proton.md 2.4 の「汎用のフォームで代わりに出すことはしない」は「managed 型の Slot が読み込まれていないときに、その代わりとして汎用のフォームを出さない」という意味に書き直す。credential 型のフォームは、代わりではなく決まった描き方である。
- 行には名前・サーバのホスト名・status を出す。needs-reauth の行には「キーを入れ直す」を出し、同じフォームをサーバを変えられない形で開く。
- OAuth のクライアントの欄や managed の準備の欄は、credential 型にはない。オンボーディングのアカウントの段は、credential 型のプロバイダーを済みとして扱う（設定するものがないため）。段の見出しの「Google accounts」は「Accounts」にする。
- client で種類によって分かれている箇所（`AccountsGroup.tsx` の `add`・`signInAgain`、`connections-view.ts`、`ConnectionsSettings.tsx`、`BotAccountsPage.tsx`、`SetupPages.tsx`）は、三項演算子の else に頼らず、種類を網羅する書き方（`switch` と `never` の検査）にする。host の `panel.ts` の `viewOf`・`methodOf`・`disconnect`、`host/connectors/panel.ts` の記述、`sign-in-request.ts` の `kindProblem` も同じ。

### 2.10 アカウントの選び方

- ツールの `account` 引数は、今は「メール → 名前」の順に探す。同じメールの接続が 2 つあるとき（2 つのサーバに同じ人）は、「メールでは選べないので名前を使う」と理由に書き、名前の一覧を出す。

### 2.11 設計ルール

- **61** の対象に `host/connections/**` を足す。秘密が文字列になる場所は次の 2 つだけにし、例外として書く: 秘密の記録を読み書きする `host/connections/credential-records.ts`、ヘッダーに付ける `host/connections/credential-http.ts`。
- **88** を広げる: `host/connections/` と `host/connectors/` の中では、credential のプロバイダーの `verify()` と、credential 用の `SecretBytes.from()` は `credential-signin.ts` と `access.ts` だけが呼ぶ。`open()` は今どおり `access.ts` だけ。（実装では `SecretBytes.from()` の場所を `access.ts` から `credential-records.ts` に変えた。2.12）
- 例外を足すたびに、違反する fixture と守る fixture、`lint.expected.json` の期待値を足す。

### 2.12 実装で確定したこと（`feat/connector-outline` の 1 段目）

- **型の置き場所**: `CredentialServerRule` と `CredentialField` は画面にも同じ形で渡すので、`shared/connections.ts` に置いた。プロバイダー・確かめ方・送り口の型は `connector-contract.ts` にある。表示には、プロバイダーの `ConnectionMethodView`（`{ kind: "credential", server, fields }`。bot-core が作り直した写し）と、接続の `CredentialConnectionView`（`server` と `parameters` を持つ）を足した。
- **確かめの時間**: `verify` には 30 秒で止まる signal を渡し、プロバイダーが signal を見なくても、30 秒で待つのをやめて断る。
- **Remote**: `botConnections.connectCredential(request)` は `CredentialConnectResult`（`shared/connections.ts`）を返す。接続できたときは `{ connected: true, view }`、キーの確かめが通らなかったときは `{ connected: false, reason }`（`ConnectorText`）にする。依頼の形の誤りは、これまでどおり呼び出しの誤り（英語の文）で返す。
  - はじめは失敗をすべて呼び出しの誤りで返し、`verify` の `reason` は英語の文（`reason.en`）だけを見せていた。Remote の誤りは文字列しか運べず、プロバイダーが日本語の文を返しても画面に出せないためである。レビューで、チャンネルの保存（`{ saved: false, reason }`）と同じく結果の値で返す形に変えた。
  - `connected: false` になるのは、`verify` の `ok: false`（プロバイダーの文をそのまま使う）、`verify` が例外を出したか 30 秒で終わらなかったとき（「<プロバイダー名> はキーを確かめられませんでした。」）、入れ直しで別のアカウントのキーを入れたとき（「このキーは <アカウント> のものです。この接続は <アカウント> です。」）の 3 つ。どれも何も書かない。
  - client は `{ connected: false }` を `ConnectionsError`（kind `check`）にし、アカウントの欄は `reason` を利用者の言語で出す（`accountsFailureText`）。
- **秘密を SecretBytes にする場所**: 2.11 では、保存した秘密の `SecretBytes.from()` を `access.ts` が呼ぶとしていた。しかしそうすると記録の文字列が `access.ts` まで届き、「秘密が文字列になる場所は 2 つだけ」と合わない。そこで、保存した値と `SecretBytes` の行き来は `credential-records.ts` だけが行うことにした（読むと `SecretBytes` を返し、書くときは `SecretBytes` を受け取る）。ルール 88 の `SecretBytes.from()` の例外は `managed-signin.ts`・`credential-signin.ts`・`credential-records.ts` の 3 つ、`verify()` の例外は `credential-signin.ts` だけにした。`access.ts` は `verify()` も `SecretBytes.from()` も呼ばない。
- **送り口が持つ鍵**: 送り口は `http.secret` の欄の `SecretBytes` だけを持ち、送るたびに `copy()` してヘッダーの文字列にする（`use()` は 1 回しか使えないため）。`release()` と確かめの終わりで wipe し、そのあとの `request` は「this connection was released」で断る。そのとき送っている途中の request も止め、同じ文で断る（レビューで足した。プロバイダーが signal を見ずに確かめが 30 秒で打ち切られたときに、鍵を付けた request が残らないようにするため）。送り口は渡された `SecretBytes` を持ち主として扱い、作れなかったときもその場で wipe する。`access.ts` と `credential-signin.ts` は、読んだ秘密・入力の秘密を、成功・失敗・例外のどの道でも `finally` で wipe する。ほかの秘密の欄は記録には残すが、今の送り口では使わない。送り先の URL がサーバの origin から外れるときも断る。
- **ヘッダーと本文**: 本文があるときは、bot-core が本文から `content-type` を付ける（json は `application/json`、bytes は `type`）。このとき `headers` に `content-type` があれば断る。本文がないときの `content-type` は許す。`GET` に本文があれば断る。値に制御文字があるヘッダー、`%2e` で書いた `.` と `..` の区切り、`%5c`（`\` を % で書いたもの）、大文字小文字だけが違う同じ名前のヘッダーも断る。送り先のパスがサーバの URL のパスの下にあることも確かめる。`%2f` そのものは断らない（GitLab のように、id の中の `/` を `%2F` で書く API があるため）。ただし `%2f` を `/` として読むと `.` か `..` の区切りになるもの（例: `/a/..%2fb`）は断る。`%2F` を `/` に戻してから `..` をたどるプロキシがあるため。本文の kind が json でも bytes でもないときも断る。鍵を付けるヘッダーの名前（`header` の `name`）に `cookie` と `host` は使えないが、`authorization` は使える（`Bearer` を付けずにキーをそのまま送るサービスのため）。
- **入力の値の検査**: 欄の値に制御文字があれば断る。秘密の欄の値は、印字できる ASCII の文字だけにする（ヘッダーに載せられない値を fetch に渡すと、誤りの文に値が出るため）。`pattern` は `u` フラグの正規表現として扱う。空の文字列は、入れなかったものとして扱う。値は依頼そのものが持つキーからだけ読む（欄のキーが `constructor` のように object がもとから持つ名前でも、入れなかったものとして扱う）。client も同じ読み方をする。`verify` の `ok: false` の `reason` に英語の文がないときは、プロバイダーの誤りとして扱う。
- **名前の初期値**: サーバの部分は `URL.host`（ポートを含む）にした。同じホスト名でポートだけが違う 2 つのサーバを見分けるため。例: `Ann (127.0.0.1:3000)`。
- **入れ直しの `authorizedAt`**: 入れ直しでは `authorizedAt` を必ず前の値より大きくする。同じミリ秒に入れ直しても、古いキーで動いていた実行の 401 が新しい記録を needs-reauth にしないため。
- **記録のサーバ**: 記録のスキーマは、`server` が 2.3 でそろえた形であることも確かめる（そろえた形でない記録は `backup-and-skip` で外れる）。画面がホスト名を出すときに、読めない URL で止まらないようにするため。
- **入れ直しのフォーム**: 入れ直しのフォームは、記録の `parameters` を `text` の欄に入れた状態で開く。空のまま送ると `parameters` が消えるため（レビューで見つけた）。
- **アカウントの照合**: `store.byAccount` は `{ at: "provider", provider, subject }` か `{ at: "server", provider, server, subject }` を受け取る（`host/connections/identity.ts`）。再サインインの照合と削除待ちの消し方も、同じ照合を使う。
- **書く順番の後始末**: `complete-signin.ts` の `keep` は `secrets: { keep, drop }` に変えた。新しい接続で送信元ポリシーか接続の記録が書けなかったら、`drop` で秘密を消してから誤りを返す。OAuth の grant も同じ扱いになった。名前の初期値は、サインインの種類ごとに `suggestedLabel` で渡す。
- **種類の誤りの文**: 頼んだ種類と、使うべきメソッドの両方を書く（例: 「Notes does not sign in with OAuth; it connects with a key: use connectCredential」）。
- **status の文**: Host の理由は「the key of <アカウント> must be entered again by the user in the bot's Connectors settings」。画面では、needs-reauth の status を「キーの入れ直しが必要」、メニューを「キーを入れ直す」にした。
- **画面**: 全体の設定では、credential 型のプロバイダーにはプロバイダー名を見出しにしたアカウントの群だけを出し、ボットを選ばずに「アカウントを追加」できる（OAuth と managed は、これまでどおりボットの設定からだけ）。案内（`guide`）があれば、群の中に「セットアップガイド」の行を出す。同意のチェックは、追加の画面のほかの切り替えと同じ `Switch` にした。`SecretInput` は `client/ui` の共通の部品にし、vaults もそれを使う。
- **オンボーディング**: 設定するもの（OAuth のクライアントか managed の準備）を持つプロバイダーがないときは、アカウントの段を出さない。credential 型のプロバイダーしかないときに、空の段を出さないため。
- **ルール 61**: 対象に `host/connections/**` を足し、`credential-records.ts` と `credential-http.ts` を例外にした。
- **status の理由の言語**（本物の Outline での確認のあと）: 「<プロバイダー名> がキーを受け付けませんでした（HTTP <status>）」が日本語の画面でも英語のままだった。理由を文字列で記録していたためである。そこで、記録の `statusReason` を `ConnectorText`（`{ en, ja? }`）にした。キーを断られたときは、Host が両方の言語の文を書く（`texts.ts` の `keyRefusedText`）。OAuth の誤りと managed のプロバイダーの理由は外から来る英語の文なので、`{ en }` だけにする。画面は利用者の言語で出し、モデルへの文は `en` を使う。
  - 記録の形: version 1 と 2 の記録は理由を文字列で持つ。そのため、スキーマは文字列と `{ en, ja? }` の両方を受け付け、読むときに文字列を `{ en }` にする（`domain.ts` の `currentConnectionRecord`）。version 2 の記録は今までどおり書き直さない。version 3 はまだ公開していないので、version は 3 のまま形だけを変え、スキーマのスナップショットを作り直した。別の欄（たとえば `statusText`）を足す案もあったが、理由が 2 つの欄に分かれるのでやめた。
- **接続の欄の status の文**（同じ確認のあと）: ボットのコネクターの設定の「アカウント」の群は、credential 型の needs-reauth にも「再サインインが必要」を出していた。また、コネクターの行は、使えるアカウントがないと「アカウントなし」と出していた。そこで、群の status（`ProviderStanding`）を `attention` にし、使えないアカウントの status と接続の種類を持たせた。文はアカウントの行と同じ `statusLabelOf`（`client/accounts/status-label.ts`）で選ぶ。credential 型の needs-reauth は「キーの入れ直しが必要」、revoked は「アクセスが取り消されました」、error は「使用できません」になる。コネクターの行は、割り当てたアカウントをすべて名前と状態で出し（「<名前>：キーの入れ直しが必要」、アクセスを許可していないものは「<名前>：アクセスが許可されていません」）、「アカウントなし」は割り当てがないときだけにした。そのため `BotConnectorAccount` に接続の種類（`method`）を足した。
- **入力の値の検査（client）**: client のフォームも、送る前に必須の欄と `pattern`（Host と同じ `u` フラグ。`shared/connections.ts` の `credentialPatternMatches` を両方で使う）を確かめる。合わない間は「接続する」を押せず、ボタンの行に理由を利用者の言語で出す（「API キー の形が正しくありません。」など。欄の名前は宣言の `label`）。Host の検査はそのまま残し、本当の守りとする。Host の誤りの文は、キーではなく欄の英語の名前を書く（例: `the field "API key" does not match its pattern`）。
- **アカウントの並び**: 全体の設定はアカウントを作った順に並べていたが、ボットの設定は、そのボットに割り当てたものを先に並べていた。そのため、割り当ての切り替えや画面の行き来で行の順が変わって見えた。どちらの画面も、Host が返す作った順（`createdAt`、同じなら id の順）にした。
- **例外の fixture**: 例外が狭いことを示すため、例外のファイルの fixture に、そのファイルが例外ではないルールの違反も入れた（`credential-http.ts` と `credential-records.ts` の `verify()` と `SecretBytes.from()` はルール 88、`credential-signin.ts` の `use()` の中の `decode` はルール 61 で止まる）。`access.ts` の fixture にも `verify()` と `SecretBytes.from()` を足し、止まることを示した。

## 3. Outline コネクター（`@loutres/dsh-bots/connector-outline`、id `outline`、sessions `main`、connections `{ kind: "credential", provider: "outline" }`）

### 3.1 プロバイダー（id `outline`）

- サーバの欄: 「Outline の URL」、例 `https://wiki.example.com`。
- 欄: `api-key`（secret、`^(ol_api_)?\w{38}$`、45 文字まで）。
- 必要なスコープ: `read` と `write`（または `*`）。`auth.info` には `read` か `auth:read`、添付の `attachments.create` には `create` か `write` が要る。下書きの共有リンクを読む `shares.info` には `read` か `shares:read` が要る（3.6）。添付を落とす `attachments.redirect` には `read` が要る。スコープが足りない操作は 403 になる。
- 送り方: `authorization: { kind: "bearer" }`、`rejected: [401]`。403（スコープが足りない、権限がない、停止されたユーザ）は needs-reauth にせず、ツールの誤りとして理由を返す。
- `verify`: `POST /api/auth.info`。`subject` は `<team.id>:<user.id>`、`displayName` は `user.name`、`email` は `user.email`、`label` は `user.name`。403 のときは「キーに auth:read（または read）のスコープがありません」と返す。3xx のときは「このURLは <Location> に転送されます。転送先のURLを入れてください」と返す。
- すべての呼び出しで `Accept: application/json` と `Content-Type: application/json` を付け、`x-api-version` と `x-client-version` は付けない（付けると markdown ではなく ProseMirror の JSON が返り、件数が見積もりになる）。
- 対応する Outline は v1.11.0 以降とする（コメントの `text` での更新、`lastRevision` の競合検査）。Outline には版を返す API がないので、版の検査はしない。古い版で使えない引数を送ったときの誤りは、そのまま理由として返す。
- 案内（`guide`）: `docs/outline-connector-setup.md`。Outline の「設定 → API」でキーを作る手順と、必要なスコープ（上に書いたもの）を書く。

### 3.2 誤りと待ち

- 応答の `{ ok: false, error, status, message }` を読み、ツールの誤りの文は「Outline: <message>（<error>）」にする。
- 429 は `Retry-After` の秒数を理由に書いて返す（ツールの中で待たない）。
- 409 `document_conflict` は「ほかの人がこの文書を変えました。読み直してから変えてください」と返す。

### 3.3 ツールと既定の権限

「下書き」は `publishedAt` が null の文書。「自分だけの下書き」は、自分が作った下書きで、`collectionId` と `parentDocumentId` が null（または自分の個人コレクションにある）で、ほかのメンバーが加えられていないもの。Outline v1.13.0 までは、コレクションにある下書きはそのコレクションを読める人が id で開けるので、自分だけの下書きには入れない。

| ツール                                                 | 内容                                                                                                                                                                                                                             | 既定                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `search`                                               | `documents.search`。文書を探す（スニペットつき）                                                                                                                                                                                 | allow                             |
| `get_document`                                         | `documents.info`。本文（markdown）と公開の状態を返す                                                                                                                                                                             | allow                             |
| `list_documents`                                       | `documents.list`。コレクションや親で絞る                                                                                                                                                                                         | allow                             |
| `list_drafts`                                          | `documents.drafts`。自分の下書き                                                                                                                                                                                                 | allow                             |
| `list_collections`                                     | `collections.list`                                                                                                                                                                                                               | allow                             |
| `get_collection`                                       | `collections.info`                                                                                                                                                                                                               | allow                             |
| `list_comments`                                        | `comments.list`。コメントの本文は ProseMirror の JSON から読める文字にして返す                                                                                                                                                   | allow                             |
| `create_draft`                                         | 自分だけの下書きを作る（コレクションも親も付けない）                                                                                                                                                                             | allow                             |
| `update_draft`                                         | 自分だけの下書きを変える。`execute` の中で文書を読み、自分だけの下書きでなければ変えずに断り、`update_document` を使うよう返す（recheck は承認のあとにしか動かないため、allow のツールでは `execute` で確かめる）                | allow                             |
| `upload_attachment`                                    | ボットのワークスペースのファイルを `attachments.create` で上げ、本文に書く markdown を返す。`documentId` があればその文書の権限で上げる。上げたファイルは、リンクを知っているワークスペースのメンバーならだれでも落とせる（3.6） | allow（ボット）/ ask（Workspace） |
| `get_attachment`                                       | 文書の添付をワークスペースに保存する。引数は添付の id か本文の `/api/attachments.redirect?id=…` のリンクと、保存先。保存先のパス・バイト数・media type を返す（下の「添付の取得」）                                              | allow                             |
| `create_document`                                      | コレクションや親の下に文書を作る（公開するか、コレクションの中の下書き）                                                                                                                                                         | ask                               |
| `update_document`                                      | 自分だけの下書きではない文書を変える（`editMode`、`lastRevision`）                                                                                                                                                               | ask                               |
| `publish_document`                                     | 下書きを公開する（`documents.update` の `publish`）                                                                                                                                                                              | ask                               |
| `move_document`                                        | `documents.move`。個人コレクションへの移動は公開になることをプレビューに書く                                                                                                                                                     | ask                               |
| `archive_document` / `restore_document`                | `documents.archive` / `documents.restore`                                                                                                                                                                                        | ask                               |
| `delete_document`                                      | `documents.delete`（ゴミ箱へ。完全な削除はしない）                                                                                                                                                                               | ask                               |
| `create_comment` / `update_comment` / `delete_comment` | `comments.*`                                                                                                                                                                                                                     | ask                               |

- ask のツールは snapshot で対象の文書（題・場所・公開の状態・`revision`）を取り、プレビューに出す。recheck で `revision` が変わっていないかを確かめ、変わっていれば断る。
- `documents.search_titles` はスコープ `write` が要るので使わない。
- `upload_attachment` のファイルの送り先: `attachments.create` は送り口で呼ぶ。ファイルそのものは、`uploadUrl` が相対（ローカル保存の `/api/files.create`）ならサーバの URL につないで、絶対（S3）ならそのまま、どちらも鍵を付けずにプロバイダーの fetch で送る（署名 `sig` か S3 の署名で通るので鍵は要らない。鍵を付けると `files:create` のスコープまで要る）。`mode: "put"` も同じ。大きさは Outline の上限（既定 1,000,000 バイト）に合わせて、上げる前に断る。
- **添付の取得**: `get_attachment` は `attachments.redirect` に `{ id }` を送り、302 の `Location`（署名付き URL）を受け取ってから、その URL を鍵なしで取る。`attachments.redirect` は `{ ok: true }` の JSON ではなく 302 を返すので、`OUTLINE_METHODS` には入れず、別の入口（`OutlineApi.redirect`）で呼ぶ。3xx 以外の応答は、ほかの呼び出しと同じ `OutlineError` の種類で断る（401 は `rejected`、403 は `denied`、404 は `failed` など）。
  - `Location` はアップロードの送り先と同じ規則（`outline/address.ts` の `signedAddress`。`/` で始まる相対はサーバにつなぎ、それ以外は http と https だけ）で URL にする。
  - 署名付き URL は鍵を付けずにプロバイダーの fetch で取る（署名で通るので鍵は要らない。付けるとスコープが余計に要る）。
  - 大きさは `downloads.maxBytes`（既定 20 MiB、100 MiB まで）で打ち切る。`Content-Length` と読んだバイト数を見て、上限を超えたら保存しない。アップロードの上限（`uploads.maxBytes`）とは意味が違うので使い回さない。
  - 文書の権限は見ない。`attachments.redirect` は、ワークスペースのメンバーなら非公開の添付でもリンクから落とせる（文書を読めるかは見ない）。添付の id は本文のリンクにしか出ず、リンクを持つ人は落とせるので、`upload_attachment` と同じく allow にする。
  - `attachments.list` は使わない。その API キーの持ち主が上げた添付しか返さず、ほかのメンバーが上げた添付を見つけられないため、添付は id か本文のリンクからだけ取る。
- 結果は文書の id・題・URL（`<server><path>`）・公開の状態を必ず含め、本文は `maxResultChars` に合わせて切る。

### 3.4 開発用の偽物

- `test/support/fake-outline.ts`: `auth.info`、文書・コレクション・コメント・添付（ローカル保存の形と S3 の形）、401・403・409・429 を返す HTTP サーバ。Outline のパスと応答の形をそのまま使う。添付の 302（ローカル保存はサーバ相対、S3 は絶対の署名付き URL）と、その URL からの取得も返す。

### 3.5 パッケージ

- `packages/dsh-bots/src/connector-outline`: `package.json`（Google と同じ形。`engines.dsh`、peer に bot-core と cordis）、`cordis.patch.yml`（id `bot-connector-outline`）、`locale/en.json`・`locale/ja.json`、`icon.svg`、`README.md`、`LICENSE`。
- `packages/dsh-bots` の `cordis.patch.yml` と依存に足す。`test/packages.test.ts` と `test/packages-bundle.test.ts` の対象に入れる。
- `docs/outline-connector-setup.md`（3.1 の案内）と、ルートの `README.md` のコネクターの一覧。

### 3.6 実装で確定したこと（`feat/connector-outline-pkg` の 2 段目）

- **ヘッダー**: 3.1 は `Content-Type: application/json` を付けるとしていたが、bot-core の送り口は本文があるときに `content-type` を自分で付け、`headers` にあれば断る。そこで、すべての呼び出しを JSON の本文つきの `POST` にし（`auth.info` も本文は `{}`）、`headers` には `accept: application/json` だけを書く。
- **文書の URL**: v1.11.0 の文書には `path` がない。そのため URL は `<server><url>` で作る（`url` は v1.13.0 では非推奨だが、まだ返る）。
- **自分だけの下書きの判定**（`model/privacy.ts`）: 次をすべて満たすときだけ自分だけの下書きとする。
  - `publishedAt` が null で、ゴミ箱にない。
  - `createdBy.id` が接続の subject の user の部分と同じ。`createdBy` がなければ、自分のものとはしない。
  - `collectionId` と `parentDocumentId` がともに null。またはコレクションが自分の個人コレクション。文書の `ownerId` が自分ならそう判断し、それ以外は `collections.info` の `ownerId` を見る。v1.11.0 には個人コレクションも `ownerId` もないので、コレクションにある下書きは自分だけのものにならない。
  - `documents.memberships` に自分以外の人がおらず、`documents.group_memberships` が空。どちらも 1 ページ（100 件）だけ読む。自分以外が 1 人でもいれば判定できるので、それで足りる。
  - `shares.info`（`documentId`）に公開の共有リンク（`published: true`）がない。Outline はコレクションのない下書きにも公開のリンクを作れ、リンクを知っていればだれでも読める（`shareLoader.ts` の `isDraftWithoutCollection`）。共有がないと Outline は 204（本文なし）を返すので、送り口の応答の読み方に「本文なし」を足した（`replyOf`）。2 段目のレビューで足した。
  - v1.11.0 と v1.12.0 の `shares.info` は、コレクションのない下書きに共有があっても 204 を返す（`loadShareWithParent` が「Collection not found」で断り、それを 204 にする）。このため、その版ではコレクションのない下書きの公開のリンクを見つけられない。ほかに読む方法（`shares.list` はコレクションのない文書を外す）もないので、この点は残す。対応する最小の版は v1.11.0 のままにし、セットアップのガイドに注意を書くだけにする（オーナーが許容すると決めた）。
  - `get_document` も同じ判定で「自分だけの下書き」か「ほかの人が開ける下書き」かを返す。モデルが `update_draft` と `update_document` のどちらを使うかを選べるようにするため。
- **`create_draft` は本文を作成のときに送らない**: `documents.create` は、本文の画像のうち外の http(s) の URL を Outline のサーバが取りに行き、添付にする（v1.11.0〜v1.13.0 の `documents.ts` の `replaceImagesWithAttachments`）。モデルが書いた URL にサーバが問い合わせるので、Allow のツールから外へ値を送れてしまう。そこで、題だけで作り、そのあと `documents.update`（`editMode: "replace"`、作った `revision` を `lastRevision`）で本文を書く。更新は `data:` の画像しか取り込まない。本文を書けなかったときは、作った下書きの id と題を誤りの文に書き、`update_draft` で書くよう返す。本文が空なら作成の 1 回だけにする。2 段目のレビューで変えた。本文のない下書きが残ることがあるが、オーナーが許容すると決めた。
- **revision の確かめ**: `update_draft` は判定で読んだ `revision` を `lastRevision` で送る。ask のツールは承認のあとに snapshot の `revision` を送る。recheck のあとで変わっても、Outline の 409 で止まる。
- **recheck で比べるもの**:
  - 文書を変えるツール（update・publish・move・archive・restore・delete）は、`revision` と場所・状態（公開か、アーカイブ・ゴミ箱、コレクション、親）を比べる。
  - `create_document` は、行き先のコレクションとその見える範囲、親の場所・状態を比べる。
  - `publish_document` は、文書のほかに、公開先のコレクションの見える範囲も比べる。
  - `restore_document` は、文書のほかに、戻す先のコレクションの見える範囲も比べる。
  - `create_comment` は文書の場所・状態だけを比べ、`revision` は見ない。承認を待つ間に文書が編集されても、コメントの意味は変わらないため。
  - `update_comment` と `delete_comment` は、コメントの `updatedAt` と文書の場所・状態を比べる。対象はコメントで、文書の `revision` はコメントの変更と関係がないため。
- **snapshot に本文を入れない**: snapshot は `maxResultChars` に収める必要があるので、文書の本文は入れない。入れるのは題・URL・状態・コレクションとその見える範囲・`revision`、公開のときは本文の中のメンションの名前、コメントのときは今のコメントの文。
- **読めないコレクション**: 文書だけを共有された人は、その文書のコレクションを `collections.info` で読めない（403 か 404）。このときも snapshot は失敗させず、プレビューに「a collection this account cannot read (<id>)」と出す。自分だけの下書きの判定では、そのような下書きは自分だけのものにしない。行き先（作成・公開・移動の先）のコレクションは読めなければ断る。コレクションの `permission` は `read`・`read_write`・`admin`・null を受け付け、null 以外はワークスペースのメンバー全員が見えるとする。
- **結果**: 文書を変えるツールとコメントのツールは、どれも結果に文書の id・題・URL・状態を入れる。`delete_document` は消す前に文書を読み、コメントのツールは操作のあとに文書を読み直す。
- **プレビュー**: 本文の中のユーザーとグループのメンション（`@[名前](mention://…/user/…)`、`…/group/…`）を「Mentions (notified)」として名前で出す。グループは「名前 (group)」と書く。グループのメンションも、文書を読めるグループのメンバーに通知されるため（`RevisionCreatedNotificationsTask`、`DocumentPublishedNotificationsTask`）。リンクの title が付いた形（`… "card")`）と、名前の中の `\]` も読む。グループは 2 段目のレビューで足した。見える範囲は「only you（個人コレクション）」「the members of this collection（`permission` が null）」「every member of the workspace (not guests)」の 3 つで書く。コレクションの中に下書きを作るときと、下書きをほかのコレクションへ移すときは、v1.13.0 までは読める人が開けることを書く。下書きを個人コレクションに移すときは、公開されることを書く。
- **`create_document`**: `collection_id` と `parent_document_id` は、どちらか 1 つだけを受け取る（子は親のコレクションに入るため）。どちらもなければ `create_draft` を使うよう返す。
- **`publish_document`**: コレクションにある下書きは、そのコレクションにしか公開しない。Outline は `collectionId` を無視するので、違う `collection_id` を受け取ったら断り、先に `move_document` を使うよう返す。コレクションのない下書きには `collection_id` が要る。
- **`archive`・`restore`・`delete`**: `archive_document` は下書きを snapshot の時点で断る（Outline もアーカイブしない）。`restore_document` はアーカイブかゴミ箱にある文書だけを受け付ける（`revisionId` での版の戻しは入れない）。`delete_document` は `permanent` を送らない。
- **戻す先**（`restore_document`）: 戻す先は `collection_id`、なければ文書のもとのコレクション。snapshot で戻す先のコレクションを読み、プレビューに名前と見える範囲を出す。下書きを個人コレクションでないコレクションに戻すときは、v1.13.0 までは読める人が開けることも書く。コレクションのない下書きは、Outline がコレクションの中にしか戻さないので（`documentRestorer.ts`）、`collection_id` がなければ断る。戻す先を読めないとき（消えたコレクションも含む）は、ほかの `collection_id` を求めて断る。2 段目のレビューで足した。
- **`move_document` の結果**: Outline の `documents.move` は、子の文書を先に、動かした文書を最後に返す（`documentMover.ts`）。そのため、結果は先頭ではなく、動かした文書の id で選ぶ。id は snapshot の文書の id（承認なしで動いたときは `documents.info` で読んだ id）を使う。
- **検索と一覧の絞り込み**: `filters`（v1.10.0 以降）ではなく、`collectionId` と `statusFilter` を使う。どちらも v1.11.0〜main で使え、状態を 1 つ選ぶだけなら足りるため。
- **結果の長さ**: `get_document` は `maxResultChars` を 100,000 にする。本文を自分で切って、続きの `offset` を返す（bot-core に切らせると、JSON の data が壊れるため）。data には本文を入れない。一覧と検索は 64,000。
- **`verify` の断り方**: 例外の文は画面に出ないので、Outline の応答で分かる失敗はすべて `{ ok: false, reason }` で返す。401 と 403（スコープ）、3xx（`Location` から `/api/auth.info` を除いた URL を出す）、JSON でない応答（Outline ではない URL）、形の違う応答、その他の Outline の誤り。`reason` は英語と日本語の両方を書く。例外になるのは、届かないときだけ。
- **誤りの文**（`outline/failure.ts`）: 3.2 のとおり「Outline: <message> (<error>)」とする。403 の `authorization_error` には、スコープか権限が足りない可能性を足す。401 は、ボットの設定でキーを入れ直すよう書く。`Retry-After` があれば、429 以外（503 など）でも待つ秒数を書く。応答が JSON でないとき・大きすぎるとき・形が違うときにも、それぞれの文がある。
- **コメントの本文**: ProseMirror の JSON を、段落ごとの行にする。メンションは `@名前`、絵文字は `:name:`、改行は改行、知らない葉のノードは `[種類]` と書く。
- **添付**: 読むファイルの上限は設定 `uploads.maxBytes`（既定 1,000,000 バイト。Outline の既定に合わせた）。Outline の上限は Outline ごとに違うので、その上限を超えるファイルは `attachments.create` が断り、その文をそのまま返す（ファイルはまだ送らない）。名前の既定はファイル名、種類の既定は拡張子から決める。本文に書く markdown は、画像なら `![名前](url)`、それ以外は Outline の書き方に合わせて `[名前 バイト数](url)` にする。POST のフォームは Outline の項目を順に入れ、ファイルを最後に置く。PUT は Outline が返したヘッダーをそのまま付ける。`uploadUrl` が `/` で始まればサーバの URL につなぎ、それ以外は http か https の URL だけを受け付ける。
- **添付を見られる人**: Outline は、ワークスペースのメンバーなら、自分だけの下書きに入れた添付でも、添付の id（リンク）で落とせるようにしている（本物の Outline 1.13.0 で、別のメンバーのキーの `attachments.redirect` が 302 から 200 になった。キーがなければ 403）。そのため「文書が見せるまではだれも見られない」とは言えない。それでも `upload_attachment` はボットでは allow のままにする。id はランダムな UUID で、ボットが markdown を書いた文書にしか出ないためである。Workspace では ask にする（`{ bot: "allow", workspace: "ask" }`）。Workspace の `readFile` は DSH の `read` と同じく Host のどのファイルも読めるので、許可のままだと、ボットが管理するセッションでプロンプト注入などがあったあと、Host のファイルが承認なしで Outline に上がりうる。ツールの説明・セットアップの案内・README にこのことを書き、ワークスペースのメンバーに見せられないファイルは上げないようにモデルに伝える。
- **共通の部品**: `untrusted`・`bounded`・`oneLine`・`mimeTypeOf`・`workspacePath`・`sizeLabel`・`toolsFor`・`connectionOf` は `@loutres/dsh-bots/mail` のものを使う。信用しない内容の枠を Gmail と同じにするためと、bot-core を実行時に読み込まないようにするため。応答の形は zod で確かめる。読み込むのは mail の main の入口だけで、IMAP と SMTP のライブラリを読まないことを `test/packages-bundle.test.ts` で確かめる（Google と同じ）。
- **設計ルール 8**: `packages/dsh-bots/src/connector-outline/index.ts` を例外に足し、fixture を足した。
- **セットアップの案内**: `docs/outline-connector-setup.md` は依頼どおり英語で書いた（`docs/google-connector-setup.md` は日本語）。

## 4. 確かめること

- 1 段目: bot-core のテスト（Red から）。黙る三項演算子の箇所（切断・表示・記述）、version 2 からの起動、2 つのサーバで同じ subject、入れ直しの照合、401 で needs-reauth と入れ直しとの競合、秘密が結果・ログ・誤りの文に出ないこと。
- 2 段目: 偽の Outline でツールごとのテスト。そのあと agent-lab の VM に Outline と動作確認用の DSH を立て、本物の Outline でキーの接続、自分だけの下書きの作成と変更、ask の承認、添付の上げを確かめる。
