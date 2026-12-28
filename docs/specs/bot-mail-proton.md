# Proton Mail コネクターと managed 型の接続 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 3 段目まで実装した。bot-core の managed 型の接続（`feat/proton-mail` の 1 段目）→ `@loutres/dsh-bots/mail`（2 段目）→ `@loutres/dsh-bots/connector-proton`（3 段目）の順に入れる。
調査の記録: `dsh-bots-wt/_notes/proton-bridge-spike.md`（Bridge 3.27.2 の検証）、`dsh-bots-wt/_notes/core-connections-analysis.md`（bot-core の OAuth 前提の洗い出し）。

## 目的

- ボットがオーナーの Proton Mail を Gmail と同じように使えるようにする（読む・整理する・下書きする。送信などの外への操作は Ask）。
- Proton には外部アプリ向けの OAuth も公開 API もないため、**公式の Proton Mail Bridge** をプラグインが DSH の Host で動かし、Bridge が出す IMAP/SMTP を使う。
- 画面の見た目は Proton 専用にする。一方で IMAP/SMTP の処理は共通ライブラリに分け、あとでほかのメールサービスのコネクターを足すときに使えるようにする。

## 0. 範囲

| 入れる                                                                            | 入れない                                                                                               |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Linux x86_64 の Host（Debian・Ubuntu・Fedora・Arch・WSL、NixOS は nix-ld が必須） | macOS・Windows・arm64 の Host（公式の Linux 版は x86_64 だけ。macOS はキーチェーンが違うので別に作る） |
| Gmail と同じくらいのツール（5.1）                                                 | フィルタ（IMAP からは扱えない）、完全削除、自動返信、Proton Calendar                                   |
| 新着メールのイベント（5.2）                                                       | IMAP IDLE（最初はポーリング）                                                                          |
| 送信元ポリシー（5.3）                                                             |                                                                                                        |
| TOTP の 2 段階認証、2 つ目のパスワード、人間確認（CAPTCHA）                       | FIDO2 のセキュリティキー（Bridge を動かすマシンに挿したキーしか使えないため）                          |

Bridge は Proton の有料プランでしか使えない。無料プランのアカウントはサインインの段階で理由を出して断る。

## 1. 層

| 層                     | 内容                                                                                                                 | 誰が持つか                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 接続の型               | OAuth 型と managed 型の 2 種類。managed 型は、プロバイダーがログインの手順と、接続を開いたときの口（access）を決める | bot-core（`connector-contract.ts`）                                     |
| サインインの流れ       | 試行（attempt）の管理、オーナーの検査、同じアカウントかの照合、送信元ポリシーの初期化、ボットへの割り当て            | bot-core                                                                |
| Bridge の管理          | 配布物の取得と検証、隔離した環境での起動と監視、gRPC での操作（ログイン、設定、ユーザの状態）                        | `@loutres/dsh-bots/connector-proton`（Host）                            |
| サインインの画面       | Proton 用のフォーム（ユーザ名とパスワード、コード、2 つ目のパスワード、人間確認）                                    | `@loutres/dsh-bots/connector-proton`（client、bot-core の Slot に登録） |
| メールの処理           | IMAP/SMTP、MIME の組み立てと解析、Authentication-Results、ツールの組み立て、新着のポーリング                         | `@loutres/dsh-bots/mail`（ライブラリ。プラグインではない）              |
| ツールとイベントの定義 | Proton 固有の名前・説明・フォルダの規則を与えてライブラリから組み立てる                                              | `@loutres/dsh-bots/connector-proton`                                    |

## 2. bot-core: managed 型の接続

### 2.1 コントラクト（`connector-contract.ts`）

```ts
type BotConnectionProvider = BotOAuthConnectionProvider | BotManagedConnectionProvider<unknown>

interface BotOAuthConnectionProvider extends ProviderBase {
  readonly kind: "oauth"
  readonly oauth: BotConnectionOAuth
  identify(accessToken: string, signal: AbortSignal): Promise<ConnectionAccount>
}

interface BotManagedConnectionProvider<H> extends ProviderBase {
  readonly kind: "managed"
  readonly readiness: { read(): ManagedReadiness; subscribe(listener: () => void): () => void }
  readonly signIn: {
    begin(request: { again?: ManagedAccount }, signal): Promise<ManagedSignInSession>
  }
  readonly accounts: {
    read(subject: string): ManagedAccountState
    subscribe(listener: (subject: string) => void): () => void
  }
  open(account: ManagedAccount, signal: AbortSignal): Promise<ManagedOpening<H>>
  remove(
    account: ManagedAccount,
    signal: AbortSignal,
  ): Promise<{ removed: boolean; reason?: string }>
}

type ManagedReadiness =
  | { state: "preparing"; step?: string }
  | { state: "ready" }
  | { state: "failed"; code: ConnectionProviderFailureCode; reason: string }
type ManagedAccountState =
  | { kind: "active" }
  | { kind: "signed-out"; reason: string }
  | { kind: "missing" }
  | { kind: "failing"; reason: string }
type ManagedOpening<H> =
  | { ok: true; access: H }
  | { ok: false; status: "needs-reauth" | "error"; reason: string }

interface ManagedSignInSession {
  readonly first: ManagedSignInStep
  submit(stepId: string, answer: ManagedAnswer, signal): Promise<ManagedSignInTurn>
  cancel(): Promise<void>
}
type ManagedSignInTurn =
  | { kind: "step"; step: ManagedSignInStep; problem?: ConnectorText }
  | { kind: "done"; account: ConnectionAccount; reference: ConnectorJson }
  | { kind: "failed"; reason: ConnectorText }
type ManagedSignInStep =
  | { kind: "form"; id; fields: readonly ManagedSignInField[] }
  | { kind: "open-url"; id; url: string }
interface ManagedSignInField {
  key
  kind: "text" | "email" | "secret" | "code"
  required: boolean
  value?: string
}
interface ManagedAnswer {
  text: Record<string, string>
  secrets: Record<string, SecretBytes>
}

type BotConnectorConnections =
  | { kind: "oauth"; provider: string; scopes: readonly string[] }
  | { kind: "managed"; provider: string }

interface BotConnectorConnection<H = OAuthAccess> {
  info: ConnectorConnectionInfo
  access: H
}
interface OAuthAccess {
  token(options?: { refresh?: boolean }): Promise<string>
}
```

- **口の型 H**: `BotConnector<A, H>`、`BotConnectorRun<A, H>` などが H を運ぶ（今の attachment の A と同じ扱いで、`registerConnector` で消す）。bot-core は H の中身を見ない。OAuth の口は `access.token()` になり、Google コネクターは `accessToken()` から書き換える。
- **手順の見た目**: ステップの文言・ラベルはプロバイダーの client 側が持つ。bot-core はステップの id・種類・フィールドのキーだけを運ぶ（2.4）。
- **登録時の検査**: `connections.kind` が形に合うか（`scopes` は oauth だけ、空は不可）。プロバイダーの kind と合わないコネクターは「使えない」とし、理由を出す。黙って受け入れない。

### 2.2 保存

- `CONNECTIONS_DOMAIN` を version 2 にする。接続の記録の `issuer` と `grantedScopes` を `authority` に移す: `{ kind: "oauth", issuer, grantedScopes } | { kind: "managed", reference }`。`reference` は秘密ではない値（Proton は Bridge のユーザ id）。
- `compatibleVersions: [1]` とし、記録のスキーマは version 1 の形（`issuer` と `grantedScopes` が直下にある）も読めるようにする（skills・managed・mains の domain と同じやり方）。version 1 の記録は起動時に `host/connections/store.ts` が一度だけ新しい形で書き直す（設計ルール 48）。送信元ポリシーの移行（`senderStore.migrate`）より前に行う。スキーマのスナップショットを更新する（ルール 27）。
- 今ある Google の接続を失わないことを、version 1 の記録を置いた状態から起動するテストで先に確かめる（Red から始める）。
- managed 型は接続ごとの資格情報の記録を持たない。Proton のセッションと鍵は Bridge の vault にあり、IMAP/SMTP の Bridge パスワードは開くたびに Bridge から読む（3.4）。`bot-core/connection-<id>` は OAuth の記録だけに使い、形の違う記録を読み違えることがないようにする（credential 型の秘密は `bot-core/credential-<id>` に置く。bot-connector-outline.md 2.2）。
- `ConnectorConnectionInfo` から `grantedScopes` を外し、`method: "oauth" | "managed"` を足す。スコープは画面のための OAuth 専用の欄に残す。

### 2.3 サインインの流れ

- Remote に `begin` / `submit` / `cancel` を足す。`authorize` と `configureClient` は managed 型を断り、`begin` などは OAuth 型を断る。すべてオーナーだけ。
- `submit` は、`stepId` が今のステップか、宣言されたキーだけか、必須の欄があるか、長さの上限を検査してから、プロバイダーに渡す。`secret` と `code` の欄は受け取ってすぐ `SecretBytes` にし、保存も記録もしない。試行の表示（snapshot）にも入れない。
- `signin.ts` を `oauth-signin.ts` と `managed-signin.ts` に分け、共通の完了処理を `complete-signin.ts` にまとめる: 再サインインのときのアカウントの照合（subject）、provider と subject による接続 id の再利用、ラベル、**新しい接続では記録より先に送信元ポリシーを `ask` で作る**（bot-connectors.md 16.2 の順番を保つ）、ボットへの割り当て。
- managed 型の services は、頼まれたコネクターそのまま（同意画面がないため）。再サインインでは今のものを保つ。
- 試行の期限・件数の上限は OAuth と同じ（10 分、20 件）。プロバイダーが同時に 1 つしかログインできないときは、2 つ目の `begin` をプロバイダーが理由つきで断る。期限切れ・取り消し・破棄のときは `session.cancel()` を呼ぶ。
- 試行の状態に `step`（今のステップと、直前の誤り）と `submitting` を足す。試行の表示はオーナーにしか見せない（今の `watch` はオーナーを検査していないので、managed の手順は `watch` の snapshot から外し、オーナー専用の `watchAttempt` で配る）。

### 2.4 画面

- bot-core はアカウントの一覧・名前の変更・割り当て・切断・状態の表示を今のまま受け持つ。managed 型では OAuth クライアントの欄の代わりに準備の状態（preparing / ready / failed と理由）を出し、ready のときだけ追加の行を出す。failed の理由はコード（`ConnectionProviderFailureCode`）から i18n の文を作って出し、Host が返す英語の `reason` は画面に出さない。
- サインインのフォームは keyed Slot `bot-core.connection.sign-in`（キーはプロバイダーの id）に、プロバイダーのパッケージが client から登録する（デスクトップのパネルと同じ方式）。Slot の props は `{ provider, attempt, begin, submit, cancel }`。Slot が登録されていないときは「<プロバイダー> の画面が読み込まれていません」と出す。managed 型の Slot が読み込まれていないときに、その代わりとして汎用のフォームを出すことはしない（credential 型のフォームは代わりではなく、決まった描き方である。bot-connector-outline.md 2.9）。
- オンボーディングのアカウントの段は、managed 型のプロバイダーでは準備の状態を出す。済みの条件は「OAuth はクライアントが設定済み、managed は ready」。

### 2.5 状態

| Bridge 側の状態                                                 | 接続の status  |
| --------------------------------------------------------------- | -------------- |
| active                                                          | `active`       |
| signed-out（Proton がセッションを切った、パスワードの変更など） | `needs-reauth` |
| missing（Bridge にそのユーザがいない）                          | `revoked`      |
| failing                                                         | `error`        |

- bot-core は起動時とプロバイダーの再登録のたびにすべての managed の接続を照らし合わせ、その後は `accounts.subscribe` で変化を受ける。書くのは `store.setStatus` だけ。
- `open()` が `ok: false` を返したときも同じように status を書く（OAuth の `invalid_grant` と同じ扱い）。
- プロバイダー全体が使えないとき（Bridge が止まっている、準備に失敗した）は接続の status に書かない。そのときは `accounts.check()` と準備状態が「Proton Mail Bridge の準備ができていません: <理由>」を出す。`needs-reauth` は「人がサインインし直す必要がある」ときだけにする。
- 切断は `provider.remove()`（Bridge からのログアウトとユーザの削除）→ 記録と割り当ての削除 → 送信元ポリシーの削除の順。

### 2.6 実装で確定したこと（`feat/proton-mail` の 1 段目と、そのレビューの修正）

- **接続の status を決めるのはアカウントの状態だけ**: status を書くのは `accounts.read()` と `accounts.subscribe` の照合だけにした。`open()` は status を書かない。`ManagedOpening<H>` は `{ ok: true, access, release() }` と `{ ok: false, reason }` の 2 つで、断られても status は変わらず、理由がツールの呼び出し元に返る（Proton の同期中など）。人がサインインし直す必要があるときは、プロバイダーが `accounts` を signed-out にして知らせる。
- **status ごとの文**: needs-reauth は「サインインし直す」、revoked は「アクセスが取り消された。サインインし直す」、error は「今は使えない: <理由>」。error に「サインインし直す」とは書かない。
- **状態の照合は ready の間だけ**: 起動時・プロバイダーの登録時・`accounts.subscribe` の通知のどれでも、readiness が ready でなければ status を書かない。readiness が変わるたびに照合し直す。準備中の Bridge がアカウントを missing と答えても、接続を revoked にしないため。missing の理由は「<プロバイダー名> no longer has this account」。
- **開いた口を閉じる**: `open()` が返す `release()` を、bot-core はツールの実行（snapshot を含む）・イベントのポーリング・送信済みの宛先の読み取りが終わるたびに 1 回呼ぶ。`host/connections/access.ts` が開き、記録が消えている・status が active でない・readiness が ready でないときは `open()` を呼ばずに断る。
- **サインインの終わり**: `ManagedSignInSession` は `cancel()` をやめ、`end(outcome)` を持つ。bot-core は、どの終わり方でもちょうど 1 回呼ぶ。`"kept"` は `done` のあと記録を保存できたとき。`"discarded"` は `done` のあと bot-core が受け取らなかったとき（別のアカウント、再サインイン中の接続の削除、形の悪い答え、reference が大きすぎる、保存の失敗）で、プロバイダーはこのセッションで足したユーザだけを消す。`"stopped"` は `done` の前に終わったとき（取り消し・期限切れ・破棄・`failed`・例外・悪いステップ）。`end` が例外を投げても、bot-core は warn に書くだけで止まらない。
- **再サインインのアカウントの照合**: プロバイダーは `begin({ again })` の `again.subject` とログインしたアカウントを比べ、違えば自分でログアウトして `failed` を返す。bot-core も照合を残し、違えば `"discarded"` で終える。今ある記録と status は変えない。
- **答えの秘密はその submit の間だけ**: `ManagedAnswer.secrets` は `submit` が終わると bot-core が wipe する。取り消し・期限切れ・破棄のときは、プロバイダーの `submit` が終わるのを待たずにすぐ wipe する。あとのステップでも要る値（人間確認のあとのパスワード）は、プロバイダーが `SecretBytes.copy()`（または `base64()`）で自分の写しを作り、`end()` で wipe する。`copy()` と `base64()` は元の秘密を使える状態のまま残す。
- **終わりかけの試行は止めない**: `done` を受けて記録を保存している間は、取り消しも期限切れも効かない。保存が終わってから、`"kept"` で終える。bot-core が止まったあと（`dispose`）に届いた答えは使わず、`begin` が止まったあとに返ったセッションはすぐ `"stopped"` で終える。
- **プロバイダーが渡すものは作り直す**: ステップ・欄・problem・reason・アカウントは、検査したキーだけで新しい値に作り直してから表示に入れる。セッションは `submit` と `end` を持つ object かを確かめる。ステップ id は `[a-z][a-z0-9-]{0,63}`。form は 1〜16 欄で、キーは重ならない。open-url は https だけ。secret と code の欄は既定値を持てない（型も `ManagedSignInField` の union で分けた）。答えは 1 欄 1024 文字まで。誤りの文にはキーだけを書き、値は書かない。
- **試行の見せ方**: `watch` の snapshot には、managed の試行の `{ kind: "step", stepId }` / `{ kind: "submitting", stepId }` と、失敗したときは決まった文（「The sign-in did not finish.」）だけを入れる。ステップの中身と本当の理由は、オーナー専用の `watchAttempt(attemptId)` が返す `ConnectionAttemptDetail`（`{ live: true, attempt, step, problem? } | { live: false, attempt }`）で配る。プロバイダーの例外の文は表示せず warn に書き、表示は「<プロバイダー名> stopped the sign-in with an error」にする。
- **開始の依頼**: `ConnectionBeginRequest` は `{ provider, services, label?, subject? }` と `{ provider, connectionId, label?, subject? }` の union。`subject` は割り当て先（ボットか Workspace）。再サインインは services を受け取らず、接続に今ある services を保つ。新しいサインインが既にあるアカウントに当たったときは、今の services と選んだ services を合わせる。プロバイダーの kind は services より先に確かめる。
- **試行の件数**: 上限は種類ごとに 20 件。あふれるときは終わった試行から消す。20 件がすべて進行中なら新しい試行を理由つきで断り、進行中の試行を黙って止めることはしない。期限切れになるのは、OAuth は waiting のとき、managed は step と submitting のとき。
- **managed の切断**: その接続の再サインイン中の試行を先に止める。次に削除待ちの記録（`removals` 表: provider・subject・reference・名前）を書き、接続の記録・割り当て・送信元ポリシーを消してから `remove()` を呼ぶ（その間に止まっても、削除待ちが残る）。消せたら削除待ちを消す。`remove()` は、もうないアカウントには `{ removed: true }` を返す。同じアカウントがサインインし直されたら、削除待ちは消して `remove()` は呼ばない。プロバイダーがいない・ready でない・`{ removed: false, reason }`・例外のときは、記録と割り当てと送信元ポリシーは消し、削除待ちを残して `revoked: false` と理由を返す。プロバイダーが ready になるたびに（登録し直しを含む）削除待ちの `remove()` をやり直し、画面には「<プロバイダー名> での削除を待っています」と出す。記録のない Bridge のユーザを消して回ることはしない（`backup-and-skip` で読めなかった記録のアカウントまで消してしまうため）。
- **種類の不一致と準備の状態**: コネクターの `connections.kind` とプロバイダーの kind が合わないとき、または managed のプロバイダーが ready でないときは、`accounts` の検査（解決・一覧・`problem()`）が理由を返し、コネクターは unavailable になる。接続の status は書かない。`services.of(provider)` は、プロバイダーと同じ kind のコネクターだけを並べる。カタログは managed の `connections` に scopes があれば登録を断る。
- **保存**: 記録のスキーマは、余分なキーを許さない 2 つの形（version 2 の `authority` を持つ形と、version 1 の `issuer` と `grantedScopes` を持つ形）の `z.union` にし、型は `z.infer` から作る。`reference` は JSON で 2048 文字まで。`openConnectionStore` が起動時に version 1 の記録を書き直し、ストアは読むときにも新しい形にそろえる（途中で止まっても次の起動で残りを書き直す）。書き直しの `put` が失敗したら bot-core は起動しない（わざと止めて気づかせる）。一度 version 2 で書くと、古い bot-core はこの保存先を開けない。下げるときはバックアップから戻す（bot-core の README に書いた）。
- **Slot の置き場所**: DSH では 1 つの子 slot を宣言できる登録は 1 つだけなので、keyed の子 slot `bot-core.connection.sign-in`（scope root）は、専用の shell.overlay の登録 `bot-core.connection-sign-in` だけが宣言する。全体の設定とボットの設定のアカウントの欄は置き場所（`SignInSeat`）を用意して共有のストアに登録し、この登録が `createPortal` でそこへ slot を描く。この登録が来ていない（読み込まれていない・壊れた）間は、置き場所が自分で「<プロバイダー名> の画面が読み込まれていません」と取り消しのボタンを出す。プロバイダーのパッケージは `ctx.slots.inject("bot-core.connection.sign-in", …)` の中で登録する（宣言する登録がなくなると子 slot も消えるため）。props の `begin` は `{ services, label? } | { connectionId, label? }` を受け取り、provider と割り当て先は bot-core が決める（slot の値で上書きできない）。`submit` は `(stepId, values)`。型は `connection-sign-in-contract.ts`。全体の設定には、どのボットの設定から始めた試行も出し、取り消せるようにした。
- **サインインの画面に渡す部品**: プラグインは bot-core の client の部品を読み込めない（client の入口がない）ので、slot `bot-core.connection.sign-in` の props に `ui`（`ConnectionSignInUi`: `Row`・`BlockRow`・`LinkRow`・`Button`・`Input`）を足し、bot-core が自分の部品を渡す（`client/accounts/sign-in-ui.ts` の `signInOwner`）。プロバイダーの画面はこれだけで描く。`Input` は bot-core の `TextInput` で、`type`（text・email・password）、`autoComplete`、`inputMode`、`name` を受け取れるようにした（3 段目のレビューの修正）。
- **設計ルール 88**: `host/connections/` と `host/connectors/` の中では、プロバイダーの `open()` は `access.ts`、`remove()` は `removals.ts`、`signIn.begin()` とセッションの `submit()` / `end()` と `SecretBytes.from()` は `managed-signin.ts` だけが呼ぶ。設計ルール 48 に削除待ちの表（`removals`。store の中では `pendingRemovals` と呼ぶ）を足した。DSH のストレージは表の名前に小文字・数字・`_` しか使えない（`UNIT_NAME_RE`）ので、bot-core・Discord・Matrix の `test/storage-names.test.ts` がすべての domain の名前を確かめる。

## 3. Proton Mail Bridge の管理（`@loutres/dsh-bots/connector-proton`、Host）

### 3.1 配布物

- 使うのは `https://proton.me/download/bridge/bridge_<version>_linux_update.tgz` の中の `bridge`（GUI を持たない本体）だけ。ランチャー（`proton-bridge`）は使わない（`updates/` のものを動かさないため）。
- 1Password の op と同じく、**バージョン・tgz の SHA-256・中の `bridge` の SHA-256 をコードに固定する**。
- それに加えて、取得のたびに tgz の `.sig`（OpenPGP の分離署名）を、コードに固定した Proton の Bridge の公開鍵（指紋 `D51E 64D3 E63E DC3E EF78 64CE E2C7 5D68 E623 4B07`）で確かめる。署名とハッシュのどちらかが合わなければ使わない。
- tgz から `bridge` だけを取り出し、一時ファイルと rename で 0700 のディレクトリに置く。バージョンを上げるときは、開発者がスクリプトで同じ検証をしてから固定した値を更新する。
- 実行時に更新のフィードは見ない。Proton が最小バージョンを上げて古い版が使えなくなったら、dsh-bots のリリースで上げる。
- Host の条件（準備の段階で確かめ、足りなければ理由を出して止める）: Linux x86_64、`/lib64/ld-linux-x86-64.so.2`、libsecret・glib・libfido2、`pass` と `gpg`。NixOS は nix-ld と、それらのライブラリが `NIX_LD_LIBRARY_PATH` にあること。確かめる方法は「検証した `bridge` を `--version` で起動できるか」と、pass と gpg の存在。

### 3.2 隔離した環境

- データの置き場はプラグインのデータディレクトリの下の `proton-bridge/`（0700）。その中に `home`・`gnupg`・`pass`・`config`・`data`・`cache`・`tmp` を作る。gRPC の unix socket のパスが 108 バイトを超えないように、`tmp` は短いパスにする。
- キーチェーンは専用の pass ストア。パスフレーズなしの GPG 鍵を `gnupg` に作り、`pass init` する。Bridge の vault の鍵はこのストアに入る。このディレクトリを読める人は vault を開けるので、守りは Host のユーザの権限と同じ強さになる（README に書く）。
- 起動は環境変数を引き継がず、`PATH`・`HOME`・`GNUPGHOME`・`PASSWORD_STORE_DIR`・`XDG_CONFIG_HOME`・`XDG_DATA_HOME`・`XDG_CACHE_HOME`・`TMPDIR`（NixOS では `NIX_LD`・`NIX_LD_LIBRARY_PATH` も）だけを渡す。引数は `--grpc --no-window --parent-pid <DSH の pid>`。IMAP/SMTP のログを出すフラグは付けない（復号したメールが入るため）。

### 3.3 起動と監視

- 準備（readiness）: 配布物の用意 → Host の条件の確認 → pass ストアの用意 → 起動 → gRPC の接続 → 設定 → ready。
- gRPC は `config/protonmail/bridge-v3/grpcServerConfig.json` の証明書を固定して TLS で接続し、すべての呼び出しに `server-token` を付ける。イベントのストリームを開いてから `GuiReady` を呼ぶ。
- 接続したらすぐ、自動更新・自動起動・テレメトリを切る（`SetIsAutomaticUpdateOn(false)`、`SetIsAutostartOn(false)`、`SetIsTelemetryDisabled(true)`）。読み返して違えば failed にする。
- `CurrentKeychain` が `pass-app` でないか、`keychain.hasNoKeychain` が来たら failed にする（Bridge は鍵がないと暗号化しない vault で動き続けるため）。
- Bridge が自分で再起動したとき（クラッシュ、`Restart`）は socket と token が変わる。`grpcServerConfig.json` を見て接続し直す。プロセスが終わったら、間隔を空けて起動し直す。回数が上限を超えたら failed にして理由を出す。
- IMAP/SMTP のポートは `MailServerSettings` で読む。STARTTLS の証明書は `ExportTLSCertificates` で書き出したものを固定する。
- プラグインが止まるとき（dispose）は Bridge を止める。`--parent-pid` があるので、DSH が落ちても 5 秒ほどで Bridge も終わる。
- Bridge は 1 つの Host に 1 つだけ動かし、すべてのボットのアカウントをそこに入れる。アドレスのモードは combined（既定）にする。
- アカウントの同期: サインインの直後と Bridge の起動のたびに、Bridge はアカウントを同期する（`syncStartedEvent` → `syncProgressEvent` → `syncFinishedEvent`）。実アカウントでは最初の同期に約 30 秒かかった。同期が終わるまで、そのアカウントは「同期中」と表示し、ツールとイベントのポーリングを動かさない（`open()` は理由つきで断る。接続の status は変えない）。

### 3.4 サインインの手順

| Bridge のイベント                      | 出すステップ                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| （開始）                               | form `signin`: `username`（email）、`password`（secret）                                                               |
| `hvRequested{hvUrl}`                   | open-url `verify`: その URL を開いて解いたら「続ける」。続けると同じユーザ名とパスワードで `Login(useHvDetails: true)` |
| `tfaRequested` / `tfaOrFidoRequested`  | form `code`: `code`（code）。`Login2FA`。`TFA_ERROR` は problem つきで同じステップ                                     |
| `twoPasswordRequested`                 | form `mailbox`: `password`（secret）。`Login2Passwords`                                                                |
| `fidoRequested`                        | failed「セキュリティキーだけのアカウントは使えません。TOTP を有効にしてください」                                      |
| `finished{userID}` / `alreadyLoggedIn` | done。subject は Proton のユーザ id、email は主アドレス、reference は `{ bridgeUserId }`                               |
| `USERNAME_PASSWORD_ERROR`              | problem つきで `signin`                                                                                                |
| `FREE_USER`                            | failed「Bridge は Proton の有料プランが必要です」                                                                      |

- Bridge の gRPC はパスワードやコードを base64 にした文字列のバイト列で受け取る。コネクターのパッケージは `SecretBytes.use()` の中でバイト列を変換できない（設計ルール 61）ので、bot-core の `SecretBytes` に base64 にした新しい `SecretBytes` を返すメソッドを足す。gRPC に渡すバッファは送ったあとに 0 で埋める。
- 手順の id やフィールドのキーには `credentials` という文字列を使わない（設計ルール 17）。
- ユーザ名とパスワードは人間確認のあとにもう一度要るので、試行が続く間だけ `SecretBytes` で持ち、試行が終わったら 0 で埋める。
- 同時に進められるログインは Bridge 全体で 1 つ。2 つ目の `begin` は「ほかのアカウントのサインインが進行中です」で断る。

### 3.5 開いたときの口

```ts
interface ProtonMailAccess {
  readonly mailbox: MailboxAccess
  readonly addresses: readonly string[]
}
```

- `open()` はそのたびに `GetUser` を呼び、状態が connected でなければ `ok: false` を返す。Bridge パスワードはコピーせず、ここで読んだ値を IMAP/SMTP のログインに使う（OAuth のアクセストークンと同じく文字列でメモリに持ち、保存しない）。
- IMAP の `ID` コマンドで `dsh-bots` と名乗る（Bridge が Proton に送る User-Agent に入るため）。

### 3.6 実装で確定したこと（`feat/proton-mail` の 3 段目）

- **固定した値**: Bridge 3.27.2。tgz の SHA-256 は `0da6c3ff1048a285477cc0e29d010f647e29564645c91c03ce233b075bd3ef79`、中の `bridge`（46,261,480 バイト）は `e204fd823dd0b9b067ed207a2bd017577cbf8acb41658d2b369964cf48670258`。公開鍵は Proton が配る `bridge_pubkey.gpg` をそのまま `src/host/bridge/proton-bridge-key.txt` に置き、指紋も `release.ts` に書いた。鍵の指紋が違えば、署名を確かめる前に断る。
- **取得と検証**: `.sig` → tgz の順に取る。https だけを使い、リダイレクトは断る（テストのため、ループバックの http だけは許す）。署名を確かめてから tgz の SHA-256 を比べる。署名の検証には OpenPGP.js（`openpgp`。Proton 自身が保守している）を使う。tgz の中の名前は `./bridge` で、gzip をストリームで展開して `bridge` だけを取り出す（ustar、GNU の長い名前、pax の `path` に対応し、リンクは断る）。置き場は 1Password と同じ決め方のデータディレクトリ（`<DSH home>/bot-connector-proton/`）の `bridge/<version>/bridge`。
- **版を上げるスクリプト**: `node packages/dsh-bots/scripts/connector-proton/bump-bridge.mjs <version>`。esbuild で `src/host/bridge/bump.ts` を組み立てて動かし、インストーラと同じ関数（`signedArchive`、`extractEntry`）で検証してから、新しい固定値を表示する。
- **Host の確認の順**: 取得の前に Linux x86_64 → `/etc/NIXOS` の有無 → `/lib64/ld-linux-x86-64.so.2` → `pass` → `gpg` を確かめ（足りない Host に 87 MB を取らない）、取得と配置のあとで `bridge --version`（出力に `Proton Mail Bridge <version>` が要る）。起動できないときは、ローダーの `error while loading shared libraries` の行を理由に入れる。NixOS では `programs.nix-ld.enable` と `programs.nix-ld.libraries` の設定を案内する。
- **環境**: `PATH` は DSH の `PATH` から作る（絶対パスの項目だけ。3.7）。`NIX_LD` と `NIX_LD_LIBRARY_PATH` は、DSH の環境にあるときだけ渡す。`process.env` を読むのは `src/host-environment.ts` だけで、Bridge の環境全体は `src/host/bridge/environment.ts` が作る（設計ルール 93）。`--parent-pid` には `src/index.ts` が `process.pid` を渡す。
- **短い `tmp`**: 3.7 で `$XDG_RUNTIME_DIR` の下に変えた（`/tmp` には置かない）。
- **pass ストア**: `gpg --batch --with-colons --list-secret-keys` で鍵を探し、なければ `--quick-gen-key "dsh-bots Proton Mail Bridge <bridge@localhost>" default default never` で、パスフレーズなしの鍵を作る。`.gpg-id` の指紋が違えば `pass init <指紋>`。
- **gRPC**: `@grpc/grpc-js` と `@grpc/proto-loader` で、タグ v3.27.2 の `bridge.proto`（GPL-3.0-or-later、パッケージの `proto/`）を実行時に読む。生成コードは持たない。使う RPC は 20 ほどで、型は `api.ts` に自分で決め、`grpc.ts` が受け取った値をその型に作り直すため、生成コードの型を外に出す必要がないから。版を上げるときも proto を差し替えるだけで済む。証明書は `checkServerIdentity` で DER のバイト列を比べて固定し、authority は `localhost` にする（IP アドレスを SNI にしない）。接続は `waitForReady` → イベントのストリーム → `Version`（token の確認）の順。
- **Bridge はクライアントがイベントのストリームを閉じると終わる**: 実機で確かめた（ログに `Client closed the stream, exiting`）。そのため、接続を閉じるときは先に `StopEventStream` を呼ぶ（Bridge は動き続ける）。止めるときは `Quit` を呼んでから閉じる。DSH が落ちると接続が切れるので、Bridge もすぐに終わる。2 つ目のストリームは `ALREADY_EXISTS` で断られる。
- **監視**: 起動の前に古い `grpcServerConfig.json` を消し、そのディレクトリを `fs.watch` で見て、token が変われば接続し直す。接続が切れたら 15 秒待ち、その間に新しい設定が出なければ（Bridge が自分で再起動しなかったとき）プロセスを止め、2・10・30・60・120 秒の間隔で起動し直す。5 回を超えたら failed にする。10 分続けて動けば回数を戻す。起動から 120 秒で gRPC が開かなければ、起動し直す。
- **設定**: `GuiReady` → 3 つの設定 → 読み返し → `CurrentKeychain` の順。違えば failed にして `Quit` を呼ぶ。`hasNoKeychain` が来たときも同じ。
- **接続するたびに**: 接続を始める前に同期中の印を消し（つないだ直後に届く `syncStartedEvent` を消さないため）、つないで設定したあと `GetUserList` でアカウントの状態をそろえる。`ExportTLSCertificates` でデータディレクトリの `certificates/<id>/` に書き出して `cert.pem` を読み、ディレクトリごと消す（`key.pem` を残さない）。
- **同期**: ログインの `finished` を受けた時点で同期中にし（`syncStartedEvent` より前に `open()` が通らないように）、`syncFinishedEvent` で外す。実機では、つなぐ前に起きた同期のイベントも、つないだあとに順に届いた。
- **アカウントの状態**: connected → active、signed-out → signed-out（理由は「Proton signed this account out of Proton Mail Bridge, for example after a password change」）、locked → failing、一覧にない → missing。`userChanged` では `GetUser`、`userDisconnected` では一覧を読み直す。
- **サインイン**: `CONNECTION_ERROR` と `HV_ERROR` は、入力したメールアドレスを残して `signin` に戻す（problem つき）。`TFA_ABORT` と `TWO_PASSWORDS_ABORT` は failed。FIDO の要求とエラーは `LoginAbort` してから failed。パスワードは `signin` で base64 にした `SecretBytes` として持ち、送るたびに `copy()` を `use()` する。gRPC に渡したバッファは送ったあとに 0 で埋め、`end()` で wipe する。`"stopped"` のとき、ログインが途中なら `LoginAbort` を呼ぶ。`"discarded"` と、再サインインで別のアカウントだったときは、`begin` の時点で一覧になかったユーザは logout と remove、signed-out だったユーザは logout に戻し、もとから connected のユーザには触らない。2 つ目の `begin` を断る文は「Another Proton account is signing in now. Finish or cancel that sign-in first.」。
- **open と remove**: `open()` は `GetUser` → 状態 → 同期中か → `MailServerSettings` → 書き出した証明書、の順に確かめる。ホストは `127.0.0.1`、ユーザ名は主アドレス、パスワードは `User.password`（UTF-8 の文字列）。`release()` は何もしない。`remove()` はユーザがいなければ `{ removed: true }`、signed-out でなければ `LogoutUser`、それから `RemoveUser`。

### 3.7 実装で確定したこと（3 段目のレビューの修正）

実機（スパイクの VM の Bridge 3.27.2）と Bridge のソース（タグ v3.27.2）で確かめたこと:

- **ロック**: Bridge は `cache/protonmail/bridge-v3/bridge-v3.lock` に自分の pid（改行なしの 10 進数）を書き、そのファイルに flock をかける。`/proc/locks` に `FLOCK ADVISORY WRITE <pid> <major>:<minor>:<inode>` として出る。ロックを持つプロセスは、`/proc/locks` のその inode の行で探し、`/proc/<pid>/exe` で何を動かしているかを確かめる（ファイルの pid だけでは、使い回された pid と区別できないため）。
- **D-Bus の自動起動**: `dbus-launch` がある Host で `DBUS_SESSION_BUS_ADDRESS` を渡さないと、Bridge がキーチェーンを調べるときにセッションバスの `dbus-daemon` が起動し、Bridge が終わっても残った。`DBUS_SESSION_BUS_ADDRESS=unix:path=<tmp>/no-bus`（ないパス）を渡すと、接続に失敗するだけで `dbus-daemon` は起動しなかった（確かめるために dbus-x11 を一時的に入れ、あとで外した）。
- **アカウントの読み込み**: `GetUserList` は vault にあるすべてのユーザを返すが、まだ読み込んでいない接続済みのユーザは `LOCKED` になる。読み込みが終わると `app.allUsersLoaded` が来る（起動ごとに 1 回、ストリームがないあいだは待ち行列に入る）。
- **同期のイベント**: 同期が済んでいるユーザでも、ユーザを読み込むたび（Bridge の起動、サインインし直し）に `syncStartedEvent` と `syncFinishedEvent` が来る（再起動のあとに実機で見た。ソースでは同期の処理が先に必ず開始を知らせ、済んでいれば何もせずに終了を知らせる）。サインインし直したあとも同期中のままになることはない。
- **ログアウト**: `LogoutUser` が出すのは `userChanged` だけで、`userDisconnected` は Proton がセッションを切ったとき（deauth）にだけ出る。

決めたこと:

- **Bridge を止める**: 止める・失敗にする・起動し直すときは、接続があれば `Quit` を送ってから閉じ、ロックを持つプロセスが自分の入れた `bridge`（`<data>/bridge/<version>/bridge`。消されたあとの「(deleted)」も含む）なら SIGTERM、10 秒待って SIGKILL。起動の前にも同じプロセスを探して止める。ほかのプログラムがロックを持っていれば「another Proton Mail Bridge uses <lock> (pid N)」で失敗にする。あきらめた接続は `close()` ではなく `quit()` で閉じる（`close()` は Bridge を動かしたままにするため）。
- **起動の前の確認**: 起動のたびに、入れた `bridge` の SHA-256 をもう一度確かめる。
- **読み込みを待つ**: 接続したら `allUsersLoaded` を待ってから `GetUserList` を読み、ready にする。5 分来なければその接続をあきらめて起動し直す。
- **設定の確認を足した**: `Version` が固定した版と同じか、`config/protonmail/bridge-v3/insecure` がないか。`grpcServerConfig.json` のソケットが Bridge の `tmp` の中にあるか。
- **Bridge が知らせる問題**: IMAP/SMTP のポートを開けなかった（`mailServerSettingsError`）→ 「Proton Mail Bridge could not open its IMAP port 1143, because another program uses it. …」で失敗にして止める。`update.force` と `UPDATE_FORCE_ERROR` → 「Proton requires a newer Proton Mail Bridge (<版>); update dsh-bots」で失敗にして止める。`userBadEvent` → そのアカウントを failing（理由つき）にし、次に接続するまで続ける。メールサーバーの問題（TLS、証明書、ログイン、接続、サーバー）の文は、ライブラリの `describeServerError`（下の 4.2）に Proton の関数（`describeBridgeError`）を渡して、Bridge のメールのポートのことだとわかる文にする。
- **環境**: `PATH` は DSH の `PATH` のうち絶対パスの項目だけを、重複なしで渡す。Bridge・gpg・pass の作業ディレクトリは隔離した `home`。`DBUS_SESSION_BUS_ADDRESS` は上のとおり。
- **短いソケットの置き場**: `<root>/tmp/bridge0000` が 107 バイトを超えるときは `$XDG_RUNTIME_DIR/dsh-proton-bridge-<ハッシュ>` を使う。`XDG_RUNTIME_DIR` がない、自分のものでない、ほかのユーザが入れるときは、理由を出して起動しない（`/tmp` には置かない）。どの専用ディレクトリも、作ったあとで持ち主と 0700 を確かめる。
- **取得**: 応答のヘッダーが 60 秒来ない、またはデータが 60 秒止まったら失敗にする。http を許すかどうかは依存として受け取る（本番は https だけ、テストはループバックの http も）。インストールのたびに、前に落ちたときの一時ファイルとほかの版を消す。tgz の中の `bridge` が 2 つあれば断り、pax の `g` と GNU の `K` は読み飛ばす。
- **サインイン**: Bridge への呼び出しは、そのたびに今の接続を使う。取り消しを Bridge に届けられなかったときは warn に書き、次に接続したときにもう一度行う。待っている手順の送信が失敗したら、その待ちも止める。終わったログインの遅れたイベントを次の試行が受け取ったときに備え、`finished` のユーザが入力したユーザ名かアドレスと合わなければ断る。ログインを始めたあとで終わるとき（failed、止める、最初のステップからやり直す）は必ず `LoginAbort` を呼ぶ。名前のないエラーの種類は「unknown」にして、種類を warn に書く。
- **画面**: サインインの画面は、bot-core が slot の props の `ui`（`Row`・`BlockRow`・`LinkRow`・`Button`・`Input`。`ConnectionSignInUi`）として渡す共通の部品で描く。説明の文は人間確認のステップの 1 行だけにした。送ったあとはパスワードとコードを下書きから消す。送っている間はフォームに `aria-busy`。メールボックスのパスワードは `autocomplete="off"` にして、ブラウザがログインのパスワードの上に保存しないようにする。
- **ライセンス**: `proto/COPYING`（GPL-3.0 の全文）と `proto/README.md`（取得元とタグ）を同梱し、パッケージのライセンスを `MIT AND GPL-3.0-or-later` にした。`LICENSE` に GPL のファイルを書いた。依存（openpgp、@grpc/grpc-js、@grpc/proto-loader）は版を固定した。
- **版を上げるスクリプト**: 署名つきの更新フィード（`linux/x86/v1/version.json` と `.sig`）も確かめ、Stable で RolloutProportion が 1 か、フィードの SHA-512 と取得した tgz が合うかを表示する。

### 3.8 実装で確定したこと（画面の確認のあとの修正）

- **gpg-agent**: pass ストアを用意したあとと、Bridge を止めるたびに、隔離した `GNUPGHOME` で `gpgconf --kill gpg-agent` を `process.ts` から実行する（DSH のサービスの cgroup に gpg-agent を残さないため）。Host の確認で `gpgconf` もあるか確かめる。
- **サインインの取り消し**: 取り消したサインインは失敗ではなく、試行の状態 `cancelled` になる（画面は「サインインを取り消しました」、色は中立）。失敗の文の `{reason}` は理由で埋める。bot-core が自分で書く理由（期限切れ、切断、OAuth の固定の理由）には日本語も付けた。
- **送信元の確かめ方の文**: 送信元ポリシーの画面の「確認できなかったメール」の文は、コネクターが `senders.verification`（必須の ConnectorText）で渡す。bot-core は Gmail の文を持たない。メールのライブラリでは `MailOptions.senderVerification` で渡す。
- **並び順**: search、list_drafts、get_thread（新しいものを残す）、送信済みの宛先の読み取りは、UID ではなく INTERNALDATE の新しい順（同じなら UID の大きい順）。search の page_token は `<UIDVALIDITY>:<INTERNALDATE>:<UID>` で、その位置より後を返す。

## 4. 共通ライブラリ（`@loutres/dsh-bots/mail`）

- プラグインではなくライブラリ。`test/support/packages.ts` と `scripts/build.mjs` にライブラリの区分を足し、プラグインの検査（locale、icon、cordis.patch、inject "bot"）から外す。設計ルール 15〜17、24、26、73 はそのまま当てはまる。
- 中身:
  - `model/`: 宛先（Gmail の `addresses.ts` を移す）、作成するメール（宛先・件名・本文・添付、返信・転送の引用、References）、プレビュー、読んだメールの形（`ReadMessage`）。
  - `mime/`: 組み立て（Date と Message-ID を付ける。Bcc はヘッダーに書かず、SMTP の宛先にだけ使う）と、生の RFC 5322 からの解析。
  - `auth/`: Authentication-Results の解析と、From のドメインとの照合。信頼する authserv-id は引数で受け取る。
  - `imap/`・`smtp/`: プロトコルを話すのはこの 2 つだけ（Matrix のアダプターと同じ考え方）。`MailboxAccess`（ホスト・ポート・TLS の方式・固定する証明書・ユーザ名・パスワード）から開く。
  - `tools/`: `MailboxAccess` とフォルダの規則（受信箱、送信済み、下書き、ゴミ箱、迷惑メール、アーカイブ、ラベルのフォルダの接頭辞）からツールを組み立てる。
  - `events/`: 受信箱の新着のポーリング。
- Gmail コネクターと同じ汎用の処理は、写さずにライブラリへ移した。Gmail コネクターはライブラリから読み込む: 宛先（`model/addresses.ts`）、作成するメールと返信・転送・下書き（`model/outgoing.ts`）、プレビュー、添付の読み込みと sha256 の照合、送信済みの宛先の数え方、snapshot の読み方、Authentication-Results の解析（`auth/results.ts`。信頼する authserv-id は引数）、MIME の組み立て（`mime/build.ts`）、send・reply・forward のツール（`tools/outgoing-tools.ts`。サービスは元のメールの読み方・転送する添付の読み方・送り方だけを渡す）、メールを EML か HTML で保存するツール（`tools/save-message-tool.ts`。読み方だけを渡す）、下書きの引数、ツールの補助（`untrusted`・`json`・`bounded`・`oneLine`・`connectionOf` など）。Gmail のふるまいは 1 点だけ変えた（4.1 の「Gmail の recheck」）。Gmail の API へのアップロードは base64url のままで、Bcc をヘッダーに書き、Date と Message-ID は Gmail が付ける。これは組み立ての明示的な選択（`{ bcc: "header", stamp: { kind: "server" } }`）で、黙った既定値ではない。

### 4.1 実装で確定したこと（`feat/proton-mail` の 2 段目）

- **パッケージの区分**: `scripts/package-kinds.mjs` にライブラリの一覧（`@loutres/dsh-bots/mail`）を置き、`scripts/build.mjs` とテスト（`test/support/packages.ts`）が同じ一覧を読む。ライブラリは `src/index.ts` を `lib/index.js` に、`src/entries/<名前>.ts` を `lib/<名前>.js` に組み立て（client などのほかの入口があればビルドが止まる）、公開する。locale・icon・cordis.patch・inject "bot" の検査はしない。代わりに、`dsh` の欄がないこと、組み立てたどの入口も `apply`・`inject` などのプラグインの名前を export しないこと（esbuild の metafile の exports で調べる）、exports が `.`・`./package.json`・`src/entries/` の各入口だけであることを検査する。
- **2 つの入口**: `.` はプロトコルを話さない部分（`model/`、`mime/build.ts`、`auth/`、kit、送信元の規則、send・reply・forward のツールの組み立て）。`./imap` は IMAP・SMTP・MIME の解析・イベント・送信済みの宛先・IMAP のツール（`mailTools`）と、その口の型。Gmail コネクターは `.` だけを読み込むので、imapflow・nodemailer・postal-mime を読み込まない（`test/packages-bundle.test.ts` が組み立てたバンドルで確かめる）。ただし npm はこれらを依存として入れる。バンドル（`@loutres/dsh-bots`）の依存には入れず、使うコネクターが `dependencies` に入れる。設計ルール 26 の対象を `packages/dsh-bots/src/mail/**` に広げた。
- **接続の口**:

  ```ts
  interface MailServer { host: string; port: number; tls: "starttls" | "implicit"; certificate: string }
  interface MailboxAccess { imap: MailServer; smtp: MailServer; username: string; password: string }
  interface MailAccount { mailbox: MailboxAccess; addresses: readonly string[] }
  ```

  IMAP と SMTP はポートが違うので、`MailboxAccess` はサーバーを 2 つ持つ。3.5 の `ProtonMailAccess` は `MailAccount` の形にする。証明書は PEM で受け取り、`ca` にその証明書だけを置き、`checkServerIdentity` で相手の証明書のバイト列が固定したものと同じかを確かめる（`rejectUnauthorized` は true のまま）。違えば `MailServerError`（problem `certificate`）。固定した証明書の期限切れは別の文で伝える。STARTTLS を出さないサーバーには、ログインせずに `tls` で断る（IMAP は imapflow の `doSTARTTLS`、SMTP は接続のあとで暗号化されているかを確かめる）。ログインの拒否は `login`。
- **使ったライブラリ**: IMAP は imapflow、SMTP は nodemailer の `SMTPConnection`、MIME の解析は postal-mime。どれも同じ作者（Postal Systems）が保守し、STARTTLS・`tls` の指定・ID・UIDPLUS・MOVE を扱える。nodemailer は SMTP の接続だけを使い、メールはこのライブラリが組み立てた生のバイト列とエンベロープで送る（Bcc をヘッダーに書かずに済む）。postal-mime は依存がなく、ヘッダーを重複も含めて元の順に返す（Authentication-Results や X-Pm-Origin を数えるのに使う）。ライブラリの外に見せる型（`ImapSession`、`MailSearch`、`Submission`、`ReadMessage` など）はすべて自前で、差し替えるときは `imap/session.ts`・`smtp/submit.ts`・`mime/parse.ts` だけを書き直す。これを設計ルール 89（imapflow は `imap/`、nodemailer は `smtp/` だけ）と 90（postal-mime は `mime/` だけ）にした。どちらもリポジトリのすべてのパッケージに当てはまり、コネクターも直接は読み込めない。
- **IMAP の ID**: `name` は `dsh-bots`、`version` はライブラリの版（`package.json` から）、`vendor` と `support-url` も付ける。
- **フォルダの規則**（`FolderPolicy`）: 受信箱・送信済み・下書き・ゴミ箱・迷惑メール・アーカイブ・All Mail のパス、ラベルの接頭辞（`Labels/`）、フォルダの接頭辞（`Folders/`）、サーバーが付ける変わらないメールの id のヘッダー（`stableIdHeader`。Proton は `X-Pm-Internal-Id`。送る側には偽れない）、送信済みの保存（`sentCopy`）。`sentCopy` は `"server-saves"`（Bridge。APPEND しない）か `"client-appends"`（SMTP のあとで送信済みに Bcc 付きで APPEND する）のどちらかを必ず指定する。`client-appends` で APPEND に失敗しても、メールは送れているのでツールは成功にし、送信済みに残せなかったことと、もう一度送らないことを結果の文に書く（2 回送らない）。
- **ツールの組み立て**: `mailTools<H extends MailAccount>({ service, folders, sender, sent, now, newId })`。`service` はコネクターの id と名前で、説明文の中のツール名（`<id>_get_message` など）とイベントの kind（`<id>.message.received`）に使う。`sender` は送信元の判定の関数（`SenderJudge`）で、Proton の規則は `protonSender`（5.3）として export した。`sent` は自分が送った Message-ID の記録（`createSentMessages`、期間と件数の上限つき）で、ツールとイベントが共有する。`now` と `newId` は送るメールの Date と Message-ID（`<newId@From のドメイン>`）に使う。イベントは `mailEvents`、送信済みの宛先は `mailSenders`。
- **Gmail の recheck**: 返信・転送の recheck は、元のメールを読み直すときに送信元ポリシーも確かめるようにした（前は確かめなかった）。承認を待つ間にその送信元が隠す側になったら、送らずに断る。Gmail の API の呼び出しが 1 回増える。厳しい側なので、このまま残す（`packages/dsh-bots/test/connector-google/senders.test.ts`）。
- **ツールの細かい決め事**:
  - search は 1 つのフォルダ（既定は受信箱）を探し、新しい順に返す。期間は `after`・`before`（YYYY-MM-DD）。続きは `page_token`（`<UIDVALIDITY>:<UID>`）で、UIDVALIDITY が変わったら断る。
  - get_message・get_attachment・save_message・返信・転送・下書きの返信元・trash・untrash は、送信元ポリシーで隠すメールなら id だけのエラーにする。search・get_thread は隠したものを数えて伝える。list_drafts・get_draft は対象外（Gmail と同じ）。
  - get_message は `BODY.PEEK[]` で読むので既読にしない。添付は get_message に出る番号（1 から）で指定する。
  - save_message は、get_message の文字では消える HTML と CSS の情報（選んだ選択肢、表、リンク先、画像）のために、メールを EML（生のバイト列）か HTML の本文（UTF-8）で保存する。get_message に HTML を足すと長すぎて切れ、モデルに渡す量も増えるので、ファイルに保存する形にした。読んだ raw をそのまま使うので、保存のためにサーバーからもう一度読まない。保存しても既読にしない。
  - get_thread は、そのメールの Message-ID・In-Reply-To・References を、All Mail で Message-ID・References・In-Reply-To のどれかに含むメールを探し、見つかったメールの id でまたたどる（4 回、1 回に 20 個の id まで）。まずヘッダーだけを読んで送信元ポリシーで絞り、見せるメールだけを本文まで読む。50 件を超えたら新しいほうを残す。
  - 1 通のメールは 40 MiB まで読む（`RFC822.SIZE` を先に確かめる）。サーバーが頼んだ部分（UID、FLAGS、INTERNALDATE、RFC822.SIZE、本文）を返さなければ、空のメールとして扱わずにエラーにする。
  - move の行き先は受信箱・アーカイブ・`Folders/` の下だけ。ゴミ箱は trash、ラベルは add_label を案内し、迷惑メールへは断る。動かすメールの id は、そのメールが入っているフォルダ（受信箱・アーカイブ・送信済み・下書き・迷惑メール・`Folders/` の下）のものだけを受け取る。ラベルのフォルダ・All Mail・Starred の id は断る（Bridge ではラベルのフォルダからの MOVE がラベルも外すため）。ゴミ箱からは untrash（Ask）を案内する。
  - remove_label は、id がラベルのフォルダのものならそれを消す。ほかのフォルダの id なら、そのメールの `stableIdHeader` の値でラベルのフォルダを探し、値がちょうど同じメールだけを消す（Message-ID は送る側が決められるので使わない）。そのヘッダーがないメールと、同じ値のメールが 2 つ以上あるときは断る。
  - 下書きは `\Draft \Seen` で APPEND し、Bcc をヘッダーに残す。update_draft は古い下書きがあることを確かめ、新しい下書きを APPEND してから古いものを消すので、id が変わる。
  - メールを 1 通ずつ消す（`UID EXPUNGE`）には UIDPLUS が要る。ないサーバーでは、ほかの `\Deleted` のメールまで消さないように断る。
  - trash はゴミ箱へ MOVE、untrash はゴミ箱の id だけを受け取り受信箱へ MOVE する。delete_folder・delete_label の snapshot はそのフォルダのメールの数で、recheck はその数が増えていたら（またはもうなければ）断る。プレビューには、ラベルを消してもメールはそのまま残ること、フォルダのメールの行き先はサービスが決めることを書く。
  - reply・forward の recheck は、元のメールを読み直して Message-ID・件名・送信者が snapshot と同じかを確かめる。id が古くなっていれば理由つきで断る。
  - 送る前に、From が `MailAccount.addresses` のどれかかを確かめる。送信元アドレスの選び方は 4.4。
  - 返信・転送の件名は元の件名の制御文字・書式文字（bidi など）を空白にしてから作る。外から来た文字列の中の `[UNTRUSTED CONTENT` と `[END OF UNTRUSTED CONTENT` は `(` に置き換え、枠を途中で閉じさせない。list_drafts・list_folders の文も枠で囲む。この 2 つは Gmail にも効く。
- **イベント**: 受信箱を EXAMINE し、`UID <uidNext>:*` で新しいメールを探す（1 回に 200 件まで。残りは次の回）。`\Draft` のメールは知らせない。key は `<コネクター id>:<メールの id>`、ref はメールの id と Message-ID。すべてのイベントに `sender` を付ける。
- **開発用の偽物**: `dev/fake-mail`（公開しない）。メモリ上のメールボックス（Bridge と同じフォルダ。All Mail にはすべてのメールが入り、ラベルは同じメールを指す）、IMAP（STARTTLS か implicit TLS、AUTHENTICATE PLAIN・LOGIN、ID、LIST・LSUB、STATUS、SELECT・EXAMINE、UID SEARCH・FETCH・STORE・COPY・MOVE・EXPUNGE、EXPUNGE、APPEND、CREATE・RENAME・DELETE、modified UTF-7 の名前）と SMTP（EHLO、STARTTLS、AUTH PLAIN、MAIL・RCPT・DATA。Bridge と同じく送信済みに Bcc 付きで保存し、自分宛ては受信箱にも同じメールを入れる）。TLS の前のログインは断る（`tls: "none"` では STARTTLS を出さず、平文のログインを受ける。クライアントが断るのを確かめるため）。`withoutCapabilities` で UIDPLUS などを外せる。`mode: "proton"` では Bridge に近づける: すべてのメールに `X-Pm-Internal-Id` を付け、送信済みのコピーに `X-Pm-Origin: internal` を付け、`deliverExternal` は外から来た `X-Pm-*` と `mail.protonmail.ch` の Authentication-Results を消して Proton のものを付け、`deliverInternal` は `internal` を付ける。1 通のメールが入るフォルダは 1 つ（受信箱・アーカイブ・迷惑メール・ゴミ箱・`Folders/` の下。COPY でもそちらへ移る）、Starred は \Flagged のメール、ゴミ箱と下書きでの削除は All Mail からも消す。SMTP は From のヘッダーがアカウントのアドレスでなければ断る。ゴミ箱・迷惑メール・下書きが Bridge の All Mail に入るかは、まだ本物で確かめていない。管理口はメールの配達、UIDVALIDITY の変更、送られたメールの一覧、クライアントの ID とコマンドの記録。テスト用の証明書は 2 組あり、固定していない証明書を断るテストに使う。3 段目の偽 Bridge はこれを使う。

### 4.2 実装で確定したこと（3 段目のレビューの修正）

- **メールサーバーの問題の文**: `MailOptions` に `describeServerError`（`(error: MailServerError) => string`）を足した。フォルダの規則と同じく必ず渡す設定で、ライブラリは既定の文を持たない。ツール（IMAP と SMTP）、新着のイベント、送信済みの宛先の読み取りで起きた `MailServerError` を、ライブラリが `explained`（`tools/context.ts`）でこの関数の文に直し、同じ problem のまま投げ直す。ほかの誤りはそのまま。サービスごとに自分の言葉を渡す（Proton は `describeBridgeError`）。

### 4.3 下書きの送信（send_draft。`feat/send-draft`）

調査の記録: `dsh-bots-wt/_notes/followups/send-draft.md`（その「Recommended」をそのまま入れた）。

- **ツール**: `send_draft`（Ask、承認の期限は 7 日、`maxResultChars` は 256,000、`exclusive: "send-draft"`）。同じ下書きの承認は、待っている間は bot-core が 1 つにまとめる（同じ引数の Ask）。1 つ目の実行中に 2 つ目を承認しても、bot ごとに 1 本ずつ実行するので、2 つ目は送った下書きの記録で断られる。別の bot が同じアカウントの同じ下書きを同時に送る場合は、この直列化の外になる。引数は `draft_id` だけで、保存してある下書きを今の中身のまま送る。下書きのない新しいメールは、今までどおり send・reply・forward で送る（承認は 1 回で、下書きも残らない）。
- **層**: 送れる下書きの決まり（`model/draft.ts`）とツールの組み立て（`tools/send-draft-tool.ts` の `draftSendingTool`）は `.` の入口に置き、Gmail もこれを使う。下書きを中立の形（`DraftContent`: ヘッダーの欄を元の順に、`threadId`、本文の形、添付）にするのはサービスの側。IMAP は postal-mime（`mime/parse.ts` の `parseDraft`）、Gmail は `format=full` の部品の木と `attachments.get`（`gmail/message.ts` の `draftContentOf`）で作る。Gmail は今までどおり postal-mime を読み込まない。
- **送れる下書き**（`draftOutgoing`）: 次を満たさなければ理由つきで断る。別の形に直して送ることはしない。
  - 本文はプレーンテキストだけ。HTML だけの下書き、`multipart/alternative`（HTML 版がある）、本文のない下書きは断る。Gmail や Proton の画面で書いた下書きはふつう HTML なので、今送れるのはおもにボットが作った下書き。
  - inline の部品（`Content-Disposition: inline` か `Content-ID` があるもの）、名前のない添付、メディアタイプとして読めない添付は断る。
  - Reply-To があれば断る（作成するメールの型に Reply-To がないため）。
  - From はちょうど 1 つの mailbox で、アカウントのアドレスであること。Gmail はアカウントのアドレスだけで、送信用のエイリアス（send-as）は使わない。IMAP は `MailAccount.addresses` のどれか。
  - To・Cc・Bcc は厳しく読む（`parseAddressList`。読めない部分が 1 つでもあれば断り、デコードするのは表示名だけ）。空の欄は宛先なしとして扱う。宛先が 1 つもなければ断る。
  - Subject・In-Reply-To・References が 2 つ以上あれば断る。In-Reply-To は Message-ID 1 つ、References は Message-ID の並びだけを受け付ける。件名に制御文字（折り返しのタブを含む）があれば断る。本文は 100,000 文字まで（`MAX_ORIGINAL_TEXT`。`model/outgoing.ts` に移し、Gmail も同じ値を使う）。添付は合わせて 20 MiB まで。
  - 残すのは To・Cc・Bcc・件名・本文・In-Reply-To・References・Gmail のスレッドと添付（sha256 つきの `AttachmentFact`。出どころは `{ kind: "draft", index }`）。下書きのほかのヘッダー（Date・Message-ID・`X-Pm-*` など）は送らない。
  - サービスが自分で足した、下書き自身を指す参照を References から外す。どの参照かは `FolderPolicy.selfReference`（必ず指定する）で決める。Proton は `{ kind: "stable-id", domain: "protonmail.internalid" }` で、外すのは `<X-Pm-Internal-Id の値@protonmail.internalid>`。Bridge の SMTP は、下書きを指す内部の参照を「送ったあとでこの下書きを消す」と読む（v3.27.2 の `internal/services/smtp/smtp.go`）。そのまま送ると、Bridge がこちらの削除と競って下書きを消してしまう。ほかの内部の参照（返信先のメールなど）は残す。`stableIdHeader` がない下書きは断る。
- **snapshot**: `DraftSnapshot`（`{ draft: { id, revision }, message }`）。`message` は送るメールそのもの（Bcc を含むすべての宛先、件名、本文、返信のヘッダー、添付の事実）。`revision` は、Gmail では下書きのメッセージの id（下書きを書き換えるたびに変わる）、IMAP では `<UIDVALIDITY>:<UID>`。Proton の画面で編集したときに Bridge が UID を変えるかはまだ確かめていないので、revision だけでなくすべての欄を比べる。
- **プレビュー**: send と同じ形（From、To、Cc、Bcc、件名、返信先、添付と sha256、本文）に、「Draft」（id）と「After sending」（Gmail は「Gmail removes the draft when it sends it.」、IMAP は「The draft is deleted from Drafts.」）を足す。
- **recheck**: 下書きを読み直し、`draftChanges` が変わった欄の名前（revision・from・to・cc・bcc・subject・body・in-reply-to・references・thread・attachments・attachment N）を返したら「draft <id> is not the one shown for approval any more (… differ)」で断る。下書きがなければ「draft <id> is not in the drafts any more: it was sent, deleted or replaced」で断る。
- **execute**: バックエンドが同じ接続の中でもう一度読み、もう一度比べ（`approvedDraft`）、添付のバイト列を `loadApproved` で sha256 と照らし合わせる。それから承認したモデルで組み立てた MIME を送るので、送られるのはプレビューに出たものになる。Allow にしたとき（承認なしの呼び出し）は snapshot がないので、読んだものをそのまま送る。
- **Gmail**: `drafts.get(format=full)` で読み、`drafts.send` に承認した MIME をアップロードする（`requestBody: { id, message: { threadId } }`、送信と同じ upload の URL）。Gmail は下書きの中身をこのバイト列で置き換えて送り、下書きを消すので、スレッドも残る。結果は「Sent draft <id> as message <id> (thread <id>).」。Gmail は `payload.headers` の値をデコードして返す前提（今までの読み方と同じ）なので、デコードには何もしない関数を渡す。
- **IMAP**（1 つの IMAP の接続の中で）:
  1. 下書きのフォルダを書き込みで開き、下書きを読み直す。
  2. snapshot と比べる。
  3. UIDPLUS がない（`ImapSession.canDeleteOne()` が false）なら、送る前に断る（snapshot でも断る）。
  4. send・reply・forward と共通の `submitOutgoing`（`tools/deliver.ts`。From の確認、新しい Date と Message-ID、Bcc はエンベロープだけ、送信済みのコピー、Message-ID の記録）で送る。
  5. 下書きの UID がまだあるかを `UID SEARCH` で確かめ、あれば `UID EXPUNGE` で消す。
  - 結果の data に `draft: { id, state, reason? }` を入れる。`removed` は消した、`gone` は送ったあとで確かめたときにはもうなかった（推測ではなく SEARCH で確かめる）、`left` は消せなかったことを表す。`left` でもメールは送れているのでツールは成功にし、「Note: draft <id> could not be removed from Drafts (<理由>), but the message was sent, so do not send the draft again.」と書く。
  - 送った下書きの id はメモリの記録（`createSentDrafts`。7 日・1000 件。`MailToolsOptions.sentDrafts`）に残す。SMTP が成功した直後、削除の前に記録する。snapshot・recheck・execute は、記録にある id を「draft <id> was already sent; delete it with <id>_delete_draft」で断る。記録はメモリだけなので、DSH を起動し直すと消える（送った Message-ID の記録と同じ）。
- **送信元ポリシー**: send_draft は返信先のメールを探さず、送信元ポリシーも確かめない。理由は次のとおり。
  - 送信元ポリシーはボットが何を読むかの決まりで、下書きはもともと対象外（list_drafts・get_draft と同じ。bot-connectors.md 16.5）。
  - reply と違い、送るときに返信先から何も取らない（引用も宛先も作らない）ので、確かめ直すものがない。
  - Message-ID で返信先を探しても、Message-ID は送る側が決められ、同じ値のメールが複数あり得るので、確かめとして弱い。
  - 返信の下書きを作るとき（create_draft の `reply_to_message_id`）は、今までどおり送信元ポリシーを確かめる。ほかのクライアント（Gmail の画面など）で作った下書きは確かめていないことになるが、それでも送るのはオーナーが承認したものだけ。
- **説明文**: create_draft を「It is not sent: the user sends it from <サービス>, or you send it with <id>_send_draft (asks first; the draft is removed after sending).」に変え、send に「To send a saved draft, use <id>_send_draft instead of sending a copy.」を足した。send_draft は「Send a saved draft exactly as it is now (plain text, its attachments, Bcc and reply headers). Refused if the draft changes before approval or has HTML.」。
- **入れなかったもの**: create_draft・update_draft の添付、HTML の下書きの送信、Gmail の send-as。
- **偽物**:
  - `dev/fake-mail` の `mode: "proton"`: 下書きのフォルダ（`\Drafts`）への APPEND では In-Reply-To・References・`X-Pm-*` を消し、`X-Pm-Internal-Id`、`References: <id@protonmail.internalid>`、`X-Pm-Origin: internal`、`X-Pm-Content-Encryption: on-compose` を付けて保存する。SMTP は、References の `<id@protonmail.internalid>` が下書きを指していれば、送ったあとでその下書きを消す。どちらも Bridge のソースのとおりにした（下の「Proton の返信の下書き」）。`refuse(command, text)` と `allow(command)` で IMAP のコマンド（`UID EXPUNGE` など）を NO で断らせ、`onSubmission` で SMTP を受けた直後に手を入れられる（送ったあとで下書きがなくなった場合のテスト）。
  - `dev/fake-google`: `drafts/send`（upload と JSON の raw）、MIME の部品の木（`multipart/alternative`、`text/html`、Content-Disposition・Content-ID）、テスト用の `createDraft`。
- **Proton の返信の下書き**: Bridge は下書きの APPEND を Proton の `CreateDraft` に変え、その雛形には In-Reply-To・References・親のメールがない（v3.27.2 の `internal/services/imapservice/connector.go`）。そのため protonmail_create_draft で作った返信の下書きは、本物の Bridge では返信のヘッダーを失う見込みが高い。**これはソースを読んで分かったことで、本物の Bridge ではまだ確かめていない。** create_draft のふるまいはまだ変えず、偽物の `mode: "proton"` をソースのとおりにして、テストもこれを前提にした（`packages/dsh-bots/test/mail/tools.test.ts` の「loses the reply headers of a reply draft on a Bridge-like server」）。本物の Bridge で確かめることは 6 章に書いた。

### 4.4 送信元アドレスの選択（from。`feat/proton-from`）

- **from 引数**: IMAP のメールツールの send・reply・forward・create_draft・update_draft は、省略できる `from` を受け取る。値はアカウントのアドレス（`MailAccount.addresses`）のどれかで、大文字と小文字は区別しない。メールの From にはアカウント側の書き方を使う。アカウントのアドレスでなければ「x@y.z is not an address of this account; use one of: a@b, c@d」で断る。
- **既定の送信元**: `from` がないときは次で決める。
  - send と、`reply_to_message_id` のない create_draft・update_draft は主アドレス（`accountEmail(run)`）。
  - reply・forward と、`reply_to_message_id` のある create_draft・update_draft は、元のメールの To と Cc にあるアカウントのアドレス。ちょうど 1 つならそれを使い、0 個または 2 個以上なら主アドレスを使う。同じアドレスが大文字と小文字の違いで 2 回出てきても 1 つと数える。これは断る条件ではなく、決めた既定の決め方。
- **reply_all の宛先**: composeReply と composeDraft は、アカウントのアドレスの一覧を引数で受け取る。reply_all では To と Cc からアカウントのすべてのアドレスを外す。元のメールの送信者が自分のアドレスかを見るときも、すべてのアドレスと比べる。返信先が自分のアドレスだけなら、元のメールの To へ返す。
- **list_addresses**: IMAP のメールツールだけにある allow のツールで、引数はない。送信元にできるアドレスと主アドレスを返す（text は `- <addr> (main)` の形、data は `{ addresses, main }`）。
- **主アドレス**: 主アドレス（`accountEmail(run)`）がアカウントのアドレスにないときは、送信元を選ぶツールは「the main address <addr> is not an address of this account; use one of: …」で断る。主アドレスからは送らない。
- **ツールの説明**: `from` の説明には `<id>_list_addresses` と、そのツールの既定の送信元を書く。send と新しい下書きは主アドレス。reply・forward・返信の下書きは、元のメールの To か Cc のアドレスがちょうど 1 つならそれ、そうでなければ主アドレス。
- **バックエンドの口**: `OutgoingBackend.sender` は「アカウントのアドレスだけ（Gmail。from 引数なし）」と「アカウントのアドレスから選ぶ（IMAP）」の判別可能な共用体で、必ずどちらかを指定する。下書きの引数の組み立ても同じ種類を受け取る。Gmail は送信元を選べない（send-as を使わない）ので、Gmail のツールに from はない。既定値で振り分けたりはしない。
- **承認**: 選んだ From は snapshot の `from` に入れ、プレビューに出す。承認なしで実行するときも、snapshot を作るときと同じ関数（`model/sender.ts` の `chooseSenderAddress`）で選ぶ。判定の材料（アカウントのアドレスと主アドレス）は snapshot の `own` に残す。承認待ちのあいだの recheck は今までどおり。

## 5. Proton Mail コネクター（id `protonmail`、sessions `main`、connections `{ kind: "managed", provider: "proton" }`）

### 5.1 ツールと既定の権限

| ツール                                                                                                                                                                                                                                                                                                                                                                                     | 既定  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| accounts（bot-core が足す）/ search / get_message / get_thread / get_attachment（VM に保存）/ save_message（EML または HTML を VM に保存）/ list_folders / move（ゴミ箱と迷惑メールへは不可）/ add_label / remove_label / mark（既読・未読・スター）/ create_folder / create_label / rename_folder / rename_label / list_drafts / list_addresses / get_draft / create_draft / update_draft | Allow |
| send（添付は VM のファイル。sha256 を snapshot に取り、送る前に照合。`from` は 4.4）                                                                                                                                                                                                                                                                                                       | Ask   |
| reply（snapshot: 元のメールのヘッダーと、quote のときは本文。recheck: Message-ID、件名、送信者。`from` は 4.4）                                                                                                                                                                                                                                                                            | Ask   |
| forward（snapshot: 元の本文と、添付を含めるときはその sha256。`from` は 4.4）                                                                                                                                                                                                                                                                                                              | Ask   |
| send_draft（snapshot: 送るメールと下書きの revision。recheck: 下書きのすべての欄。送ったあとで下書きを消す。4.3）                                                                                                                                                                                                                                                                          | Ask   |
| trash / untrash / delete_draft / delete_folder / delete_label（それぞれ対象の snapshot つき）                                                                                                                                                                                                                                                                                              | Ask   |
| events_list / events_ack（届け方が queue のとき）                                                                                                                                                                                                                                                                                                                                          | Allow |

- search は Gmail の検索式ではなく、構造化した条件（差出人、宛先、件名、本文、期間、未読、フォルダ）を受け取って IMAP の SEARCH にする。
- メールの id は `<フォルダ>:<UIDVALIDITY>:<UID>`。UIDVALIDITY が変わった id は「古い id です」で断る。
- get_thread は Bridge が THREAD を持たないため、References と In-Reply-To を All Mail で Message-ID 検索してたどる。
- ラベルは `Labels/<名前>`、フォルダは `Folders/<パス>` のフォルダとして見える。add_label は COPY、remove_label はラベルのフォルダからの削除。
- 外から来た本文・件名などは Gmail と同じ `[UNTRUSTED CONTENT …]` の枠で囲む。

### 5.2 イベント

- `protonmail.message.received`: 受信箱を 60 秒ごとに見る。カーソルは `{ uidValidity, uidNext }`。初回は基準点だけ記録する。UIDVALIDITY が変わったら基準点を取り直して gap を返す。
- 自分が送ったメールは `self`（判定は 5.3）。SMTP で送ったメールの Message-ID を覚え、送信元が `self` で、Message-ID がその記録にあるときだけ `own` として知らせない。Message-ID は送る側が決められるので、それだけでは `own` にしない（ボットのメールを受け取った人が同じ Message-ID で送っても、イベントは消えない）。自分宛てに送ったメールは、送信済みと同じメッセージとして（`X-Pm-Origin: internal` で）受信箱にも出るので、これも `own` になる。
- 送信は Bridge が送信済みに保存するので、APPEND はしない。Bcc はヘッダーに書かず、エンベロープにだけ入れる（6 章で確かめた）。

### 5.3 送信元ポリシー

- 判定に使うヘッダーは、Bridge が作るものではなく Proton のサーバーが保存したもの（`_notes/proton-bridge-headers.md`）。ヘッダーは「最初の値」ではなく、生のメッセージの中の数で判定する。
- `self`: 次のすべてを満たすとき。From が接続の `addresses` のどれか。`X-Pm-Origin` がちょうど 1 つで、値が `internal`。Authentication-Results が 1 つもない。From は外の送信者でも書けるので、From だけでは `self` にしない（Gmail は送る側には偽れない SENT ラベルで判定していた）。満たさないメールは、From が自分のアドレスでも、下の規則でふつうに `external` か `anonymous` として判定する。
- `external` で確認できた（verified）: 次のすべてを満たす。
  - `X-Pm-Origin` がちょうど 1 つで、値が `external`。
  - authserv-id がちょうど `mail.protonmail.ch` の Authentication-Results の中に、`dmarc=` の結果がちょうど 1 つあり、それが `pass` で、`header.from` が From のドメインと同じ。
  - ほかの authserv-id（`mailinNNN.protonmail.ch`、`mx.google.com` など）の Authentication-Results と `ARC-*` は見ない。
- `external` で確認できた（Proton 内部のメール）: 次のすべてを満たす。
  - `X-Pm-Origin` がちょうど 1 つで、値が `internal`。
  - Authentication-Results が 1 つもない（PGP/MIME の内側のヘッダーが表に出る経路を防ぐ）。
  - From のドメインが `proton.me`、`protonmail.com`、`protonmail.ch`、`pm.me` のどれかか、そのサブドメイン（`notify.proton.me` など。Proton 自身からのお知らせは `@notify.proton.me` から届く）。`notproton.me` や `proton.me.example.com` は当てはまらない。
- それ以外は確認できない送信元（bot-connectors.md 16.1）。From のヘッダーがちょうど 1 つで、その中が 1 つの mailbox でなければ `anonymous`。mailbox は生のヘッダーから読み、エンコードを戻すのは表示名だけにする（アドレスを encoded word で書いたメールはアドレスとして読まない）。一部でも読めない部分があれば `anonymous`。Proton が authserv-id を変えたときは、すべて確認できない側に倒れる。
- 信頼の根拠と限界は README に書く: Proton が外から来た偽のヘッダーを消すことは文書になっておらず、第三者の実験が根拠であること（6 章）。インポートしたメール（Easy Switch など）は元のヘッダーを持ったまま入るので、ボットのアカウントでは使わないこと。
- `senders.recipients`: 送信済みフォルダの最近のメール（最大 200 件。INTERNALDATE の新しい順）の To / Cc / Bcc（自分のアドレスを除く）。

### 5.4 実装で確定したこと（`feat/proton-mail` の 3 段目）

- コネクターの名前は「Proton Mail」、プロバイダーの id は `proton`、名前も「Proton Mail」で、案内（guide）はパッケージの README。
- フォルダの規則: `INBOX`、`Sent`、`Drafts`、`Trash`、`Spam`、`Archive`、`All Mail`、`Labels/`、`Folders/`、`stableIdHeader: "X-Pm-Internal-Id"`、`selfReference: { kind: "stable-id", domain: "protonmail.internalid" }`（4.3）、`sentCopy: "server-saves"`。送った下書きの id の記録も 7 日、1000 件まで。
- 送信元の判定はライブラリの `protonSender` をそのまま使い、パッケージでは足さない。送った Message-ID の記録は 7 日、1000 件まで。
- コネクターのパッケージは imapflow・nodemailer・postal-mime を読み込まず、`@loutres/dsh-bots/mail`（`protonSender`）と `@loutres/dsh-bots/mail/imap`（ツール、イベント、送信済みの宛先、フォルダの規則の型）だけを使う。

## 6. 実アカウントで確かめたこと（2026-11-30、Bridge 3.27.2、スパイクの VM）

| 項目             | 結果                                                                                                                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| サインインの手順 | ユーザ名とパスワード → 人間確認（`Code=9001`、`https://verify.proton.me/?methods=captcha&token=…`）→ 解いて続ける → 追加 → 同期。このアカウントでは 2FA と 2 つ目のパスワードは出なかった    |
| 再起動           | Bridge を止めて gRPC のモードで起動し直しても、入力なしで `CONNECTED`。設定（自動更新・自動起動・テレメトリ）とキーチェーン（`pass-app`）も残った                                            |
| IMAP             | `GetUserList` の `password`（22 バイトのバイト列）と主アドレスで STARTTLS のログインができた。capability は `AUTH=PLAIN ID IDLE IMAP4rev1 MOVE STARTTLS UIDPLUS UNSELECT`                    |
| フォルダ         | `INBOX`(\Inbox)、`Sent`(\Sent)、`Drafts`(\Drafts)、`Archive`(\Archive)、`Spam`(\Junk)、`Trash`(\Trash)、`All Mail`、`Starred`、`Folders/…`（入れ子あり）、`Labels/…`。日本語の名前もそのまま |
| 外部のメール     | `X-Pm-Origin: external` と、`mail.protonmail.ch` の Authentication-Results が 4 行（dmarc、spf、arc、dkim）。送信元の `ARC-*` と `DKIM-Signature` も残る                                     |
| 内部のメール     | `X-Pm-Origin: internal`。Authentication-Results なし                                                                                                                                         |
| SMTP             | Bridge が送信済みに自分で保存する（APPEND は要らない）。エンベロープにだけ入れた宛先は Bcc として扱われ、送信済みのコピーにだけ `Bcc:` が付く                                                |
| 自分宛て         | 自分に届いたメールは送信済みと同じメッセージ（同じ `X-Pm-Internal-Id`）として受信箱にも出る                                                                                                  |

まだ確かめていないこと:

- 外から送られた偽の `X-Pm-Origin` と `Authentication-Results: mail.protonmail.ch` を Proton が消すか（5.3）。lab のネットワークは外向きの 25 番ポートが塞がっているため、試せなかった。今は第三者の実験（[nanoclaw#4218](https://github.com/nanocoai/nanoclaw/issues/4218)）だけが根拠。
- TOTP と 2 つ目のパスワードの手順（このアカウントでは出なかった）。偽の Bridge でだけ試した（2026-11-30 の確認用の DSH でも、このアカウントでは出なかった）。README にも書いた。
- Sentry への送信が起きるか（テレメトリを切っても送るなら README に書く）。
- 下書き（4.3）: Bridge が返す下書きのヘッダー・References・MIME の形。protonmail_create_draft の返信の下書きが In-Reply-To と References を失うか（ソースからはそう読める）。send_draft の SMTP と削除のあとで、送信済みにちょうど 1 通残り、下書きが残らないか。Proton の画面で編集した下書きの UID が変わるか。

## 7. 開発用の偽物

- `dev/fake-proton-bridge`（公開しない）: Bridge の gRPC（ログインの手順と、人間確認・2FA・2 つ目のパスワード・失敗を外から起こせる管理口）と、IMAP/SMTP のサーバをメモリ上に持つ。IMAP/SMTP には `dev/fake-mail`（4.1）を使う。偽 Google と同じく、テストは bot-core の本物のモジュールを通してこれに対して動かす。
- 配布物の取得と検証のテストは、偽の配布元（ローカルの HTTP）と偽の tgz で行う。

### 7.1 実装で確定したこと（`feat/proton-mail` の 3 段目）

- `dev/fake-proton-bridge` は、テストの中で動かす `createFakeBridge` と、プロセスとして動かす `runFakeBridge` の 2 つの形を持つ。`fakeBridgeProgram` は Node で動く実行ファイルの中身を作り、テストはそれを偽の tgz の `./bridge` に入れて、本物と同じ取得・検証・起動の道筋を通す。
- 本物と同じ手順: `grpcServerConfig.json`（一時ファイルと rename）、証明書と `server-token`、ストリームが 1 つだけ（2 つ目は `ALREADY_EXISTS`）、つなぐ前のイベントの待ち行列、`StopEventStream` を呼ばずにストリームが閉じられたら終わること、パスワードとコードは base64 の文字列のバイト列で受け取ること。設定とユーザは `fake-vault.json` に残り、起動し直しても CONNECTED のまま。自分で再起動すると、もう一組のテスト用証明書と新しい token に変わる。
- 管理口は HTTP（ポートは `fake-admin.json`）: アカウントの追加（人間確認、TOTP、2 つ目のパスワード、無料プラン、FIDO だけ、同期を止めておく）、サインアウト、同期の開始と終了、`hasNoKeychain`、キーチェーンや設定の変更、外部・内部のメールの配達、再起動、クラッシュ、状態の読み出し。`fake-launch.json` に引数と環境変数の名前を書く。メールは `dev/fake-mail` の `mode: "proton"` で持つ。
- テストの `gpg` と `pass` は Node の偽物で、呼ばれた引数と環境を書き残す。OpenPGP の鍵はテストのたびに ECC で作る。配布物のテストはローカルの HTTP で、正しい tgz、SHA-256 の違い、署名の違い、中の `bridge` の違い、404 を確かめる。
- 通しのテスト（`test/end-to-end.test.ts`）は bot-core の `connectionsSetup`（本物の managed-signin、managed-status、access、removals、broker）に、本物の runtime をつなぐ: 準備 → 人間確認と 2FA のサインイン → 同期中の拒否 → ツール → 新着のイベントと確認できた送信元 → 許可のあとの送信と、送った相手の一覧 → サインアウトで needs-reauth → サインインし直し → Bridge の自己再起動 → 切断で Bridge から削除 → 2 つ目のサインインの拒否 → 停止で Bridge が終わること。

## 8. 設計ルールに足すもの

- Bridge のプロセスを起動するのは `packages/dsh-bots/src/connector-proton/host/bridge/process.ts` だけ（固定した `bridge`、シェルなし、渡した環境変数だけ）。
- Bridge の gRPC を話すのは `src/host/bridge/grpc.ts` だけ。
- `process.env` をこのパッケージで読まない。
- IMAP/SMTP を話すのは `@loutres/dsh-bots/mail` の `imap/`・`smtp/` だけ。

### 8.1 実装で確定したこと（`feat/proton-mail` の 3 段目）

設計ルール 91〜96 として `docs/design-rules.md` に足した（どれも GritQL）。91: プロセスを起動するのは `src/host/bridge/process.ts` だけ。92: `@grpc/*` を読み込むのは `src/host/bridge/grpc.ts` だけ。93: `process.env` を読むのは `src/host-environment.ts` だけ。94: `openpgp` を読み込むのは `src/host/bridge/signature.ts` だけ。95: `--log-imap` と `--log-smtp` の文字列は書かない。96: ファイルを書くのは `src/host/bridge/install.ts` だけ。IMAP/SMTP のライブラリについては、ルール 89・90 がすべてのパッケージに当てはまるようになった（2 段目の修正）。設計ルール 26 は `src/host/**` にそのまま当てはまり、タイマーは `src/index.ts` の `later` を渡す。設計ルール 8 の例外に `src/index.ts` を足した。
