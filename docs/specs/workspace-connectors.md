# Workspace のコネクター 仕様

状態: 第 1 段階を実装した（2026-12-05、ブランチ `feat/workspace-connectors`）。8 章の画面も実装した。第 2・第 3 段階はまだ。実装で決めたことは 13 章に書く。

## 目的

ボットに足しているコネクター（Outline、Proton Mail、Gmail、カレンダー）を、オーナーが DSH の Workspace で使う普通のセッションでも使えるようにする。
オーナーが「このセッションで Wiki を調べたい」「メールを読みたい」と思ったときに、ボットを経由せずにそのセッションから直接使えるようにする。

## ユーザと決めたこと（2026-12-05）

- 使えるようにする単位は DSH の Workspace。オーナーが Workspace ごとに選ぶ。
- 対象は、アカウントの接続（`connections`）を持つコネクター。今は Outline、Proton Mail、Gmail、カレンダー。
- 読むだけのツールで足りる。承認がいる操作もできればうれしい。
- 承認がいる操作は、ボットの承認のトレイ（11 章の Web のトレイ、Discord のカード）には出さない。そのセッションの中で、DSH の普通の承認カードで決める。
- ボットが管理する Workspace のセッションにも出す。オーナーがボットにその Workspace を許可した時点で、その Workspace で使えるツールをボットが使えるようになるのは当然のこととする。
- 承認カードには、見出し（短い文）と呼び出しの引数だけを出す。プレビューの本文（返信元のメールなど）をカードに出す仕組みは作らない。
- 添付をファイルに保存するツールも Workspace で使えるようにする（第 3 段階）。

## 1. 範囲

- **入れるもの**: Workspace ごとのコネクターの有効化、アカウントの割り当て、ツールの権限（許可 / 確認 / 禁止）、そのセッションへのツールの提供、セッションの中での承認。
- **入れないもの**:
  - デスクトップ、ブラウザ（VM が前提。ボット専用のまま）。
  - イベント（`<connector>_events_list` / `_events_ack`、notify / queue）。届け先の Main が Workspace には無い。
  - `connector_pending_list` / `connector_pending_cancel`。承認待ちを台帳に残さないので要らない（7 章）。
  - ボットの台帳（`actions` 表）、Main への notice、Web のトレイ、Discord のカード。Workspace の呼び出しはどれにも載せない。

## 2. 使い手（subject）

今の bot-core では、コネクターの有効化・割り当て・権限・実行の文脈のキーがすべてボットの id になっている。これを「使い手」に広げる。

```ts
type ConnectorSubject =
  | { readonly kind: "bot"; readonly botId: string }
  | { readonly kind: "workspace"; readonly workspaceId: string }
```

- 設定（`settings.ts`）、権限（`permissions.ts`）、アカウントの割り当て（`connections` の grants と `accounts.ts`）、実行の文脈（`runs.ts`）は `ConnectorSubject` を受け取る。
- ボットにしか意味が無いもの（準備、常駐リソース、VM のスペック、イベント、台帳、notice）は、型で `kind: "bot"` に限る。Workspace を渡せる口を作らない。
- 承認の扱いは使い手で分かれる。ボットは今の broker（台帳に積み、オーナーが後で決める）、Workspace はセッションの中の承認（7 章）。`broker.ts` に Workspace の分岐を足さず、別の部品にする。

## 3. コントラクトの変更

### 3.1 コネクターが受ける使い手

```ts
interface BotConnector {
  readonly subjects: readonly ("bot" | "workspace")[] // 必須。補完しない
}
```

- 必須項目にする（設計ルールどおり、既定で補わない）。今のコネクターには全部書く: デスクトップ・ブラウザは `["bot"]`、Outline・Proton・Gmail・カレンダーは `["bot", "workspace"]`。
- `"workspace"` を含めてよいのは、`connections` を持ち、`preparation`・`attachment`・`minimumSpec`・`requires` を持たないコネクターだけ。カタログが登録のときに検査して断る。
- `"workspace"` を含むコネクターは、ログインを使うツール（`vault: true`）も持てない。`run.vault` はボット専用だから（3.2）。これもカタログが断る。
- `sessions`（`main` / `working` / `bot`）はボットの中のどのセッションに出すかの指定のまま。Workspace には効かない（5 章）。

### 3.2 実行の文脈

`BotConnectorContext.bot` をやめ、使い手を表す `subject` にする。

```ts
type ConnectorRunSubject =
  | { readonly kind: "bot"; readonly id: string; readonly name: string }
  | { readonly kind: "workspace"; readonly id: string; readonly title: string }
```

- Outline、Google、Proton、bot-mail は `run.bot` を使っていない（2026-12-05 に確認）。デスクトップとブラウザは使い手がボットだけなので、型で bot に絞った文脈を受け取る。
- `run.vault`（1Password のログイン）はボット専用のまま。Workspace の実行には渡さない。

### 3.3 ファイル

今の `run.environment`（ボットの VM への SSH。`exec` / `spawn` / `readFile` / `writeFile`）を、ファイルだけの口と、VM の口に分ける。

```ts
interface BotConnectorFiles {
  readonly workspace: string
  readFile(path: string, options: { maxBytes: number }): Promise<Uint8Array>
  writeFile?(path: string, data: Uint8Array, options?: { mode?: number }): Promise<void>
}
```

- ボット: 今の VM の口がそのまま `files` を満たす（`writeFile` あり）。`exec` / `spawn` はボット専用のコネクターだけが受け取る。
- Workspace: `readFile` は DSH の `ctx.fs`（`resolve` をセッションの作業ディレクトリ基準で → `readBytes`）。DSH の `read` ツールと同じく、読むことはサンドボックスで制限されない。
- Workspace の `writeFile`（第 3 段階）: `ctx.fs` にはバイト列を書く口が無い（`writeText` だけ）。そこで DSH の bash と同じ道を通す。
  1. `ctx.sandboxPolicy.resolve({ session })` で、そのセッションのサンドボックスのモードと Workspace の根を求める。
  2. 一時ファイルに書いて rename する短い `sh` の argv を `ctx.sandbox.confine(argv, policy)` で包む。
  3. `ctx.subprocess.spawn` で走らせ、データは stdin で渡す（VM の `writeFile` と同じ手順）。
  - サンドボックスが拒めば、DSH のファイルのツールと同じくそのモードを添えたエラーを返す。拒まれた書き込みを別の方法でやり直さない。
  - `sandbox` / `sandboxPolicy` / `subprocess` のどれかが無い DSH では、Workspace の `writeFile` を作らない。
- ファイルを書くことが目的のツール（Gmail の `gmail_get_attachment`、Proton の `get_attachment` など。添付をファイルに保存する）は、定義に `files: "write"` と書く。Workspace では `writeFile` が無い間はそのツールを出さない。ファイルを読むだけのツール（添付を付けた送信、Outline の `outline_upload_attachment`）は出す。

## 4. 設定と保存

- 保存は今のドメインに表を足す（feedback の `workspaces` 表と同じく、表の追加は互換の変更として扱い、版は上げない）。
  - `dsh_bot_connectors`: `workspace_settings`（キー `<workspaceId>:<connectorId>`、`{ workspaceId, connectorId, enabled, values, updatedAt }`）、`workspace_permissions`（キー `<workspaceId>:<connectorId>:<tool>[:<connectionId>]`）。
  - `dsh_bot_connections`: `workspace_grants`（キー `<workspaceId>:<connectionId>`）。
  - 表の名前は DSH の保存の規則（`^[a-z][a-z0-9_]*$`）に合わせて小文字と `_` にした。最初の案の `workspaceSettings` などは DSH が断る（13 章）。
- 既存のボットの表と記録の形は変えない。
- 書き込みは今の設計ルールの各ストアだけ（ルール 48 の `host/connections/store.ts` など）に寄せ、GritQL の対象に新しい表の名前を足す。
- DSH から Workspace が消えたら、その Workspace の記録をすべて消す（`domain/changed` の `workspace`、起動時にも 1 回。feedback §14 と同じ）。
- 既定: どの Workspace でもすべてのコネクターが無効。ツールの権限はコネクターの既定（bot-connectors.md 9 章の表）。
- 1 つの接続（アカウント）を、ボットと Workspace の両方に割り当てられる。接続を切ると、両方の割り当てが消える。

## 5. ツールの出し方

- Workspace のツールは Host のツールとして登録し、`when` で出す相手を絞る（設計ルール 34 の例外に、新しい登録のファイルを足す）。
- `when` が真になるのは、次をすべて満たすとき。
  1. セッションの親をたどった一番上のセッションが Workspace に属している（feedback §14 の `rootOf` と同じ）。
  2. その Workspace でコネクターが有効。
  3. そのツールの権限が、割り当てたアカウントのどれかで「禁止」でない。
- ボットが管理するセッション（Main の `session_start` で始めたもの）も、人のセッションと区別しない。その Workspace の設定がそのまま効く。
- ボットの Agent には、isolation で Host のツールが見えない。ボットの行（`env-bot-core-connectors`）が同じ名前のツールをボットの範囲で登録しても、DSH の登録は「範囲のツールが全体のツールを隠す」ので衝突しない。これをテストで確かめる。
- ツールの説明は Workspace ごとに変えない（1 つの登録に 1 つの説明しか持てないため）。ボット向けの「承認待ちの結果が返ることがある」の文は使わず、確認がいるツールには「実行の前に、ユーザに承認を求めることがある」とだけ書く。Workspace の承認はその場で決まり、待ちの結果を返さないので、この文で足りる。
- 「確認がいるツール」は、Workspace での既定の権限が確認のツールと、コネクターが有効などれかの Workspace で確認になっているツール（ツール単位か、割り当てたアカウント単位）とする。オーナーはどのツールも確認にできるので、Workspace の設定が変わってこの判定が変わったら、そのツールを登録し直して説明を変える。
- `<connector>_accounts` は Workspace でも出す（割り当てたアカウントだけを並べる）。

## 6. 実行

1. 呼んだ Agent から一番上のセッションと Workspace を求め、5 章の条件を確かめ直す（`when` の後に設定が変わることがあるため）。満たさなければ何もせずに断る。
2. `account` 引数を、その Workspace に割り当てたアカウントから解決する（ボットと同じ規則）。
3. 権限を求める（Workspace × コネクター × ツール × 接続 → Workspace × コネクター × ツール → コネクターの既定）。
4. 許可なら実行する。確認なら 7 章、禁止なら断る。

- 実行の文脈は `subject: { kind: "workspace", ... }`、`files`（3.3）、`connection`、`senders`（送信元ポリシーは接続ごとなので、ボットと同じものが効く）。
- 結果の形（`text` / `data` / `images`）、`maxResultChars`、画像の扱いはボットと同じ部品を使う。
- `exclusive` の直列化は、使い手 × コネクター × キーごと。

## 7. 承認（第 2 段階）

ボットの承認のトレイには出さない。DSH の `approval` サービス（`@deepseek-ai/dsh-user-approval`）で、その場でオーナーに聞く。

1. `snapshot` があれば読む（I/O あり。ボットの Ask と同じ）。
2. `preview(args, snapshot)` を作る。
3. `approval.request({ agent, toolName, callId, reason, displayReason, signal })` で聞く。
   - `reason`（監査用、英語）: `<connector name> as <account email>: <preview title>`。
   - `displayReason`（カードの見出し、en / ja）: 同じ内容を利用者の言語で。
   - カードには `callId` で、そのツール呼び出しの引数が並ぶ。
4. 結果が `allowed-once` のときだけ、`recheck` → `execute` の順に走らせる。`trigger` は `{ kind: "approval", actionId, approvedAt, snapshot }`。`actionId` は呼び出しごとに新しく作る id で、台帳には書かない（`approval/asked` の監査記録と結びつけるためにログに出す）。
5. `rejected` / `cancelled` / `unavailable` は、何もせずにその理由をモデルに返す。

- 承認の確認が無効なセッション（ポリシー `never`）では、DSH が確認を出さずに断る。確認がいるツールは呼べるが、必ず断られる。
- 承認はターンの間だけ有効（DSH の決まり）。ターンが止まれば取り下げられ、実行しない。
- プレビューの項目と本文はカードに出さない（ユーザと決めたこと）。見出しの文と、カードの下に並ぶ引数で判断してもらう。
- ボットが管理するセッションでの承認も、DSH の決まりどおりオーナーが Web UI で答える（bot-managed-sessions.md 10.6）。Main は答えられない。

## 8. 画面

- dsh-bots の設定に「ワークスペース」の節を足す。DSH の Workspace を一覧にし、Workspace ごとのページで次を変えられる。
  - コネクターごとの有効化（`subjects` に `"workspace"` を含むものだけ並べる）。
  - プロバイダごとのアカウントの割り当て（ボットの設定のアカウント欄と同じ部品）。
  - ツールごとの権限（ボットの設定と同じ部品。既定が確認 / 禁止のツールを許可にするときだけ確認を挟む）。
- 準備状態の表示は、アカウントが無いときの「アカウントをつないでください」だけ（準備も VM も無い）。
- 部品は使い手を受け取る形にして、ボットと Workspace で同じものを使う。
- 画面の形は 13.5 に書く。

## 9. Remote

- `workspaceConnectors` サービスを足す: `watch(workspaceId)`、`configure(workspaceId, connectorId, change)`、`setPermission(workspaceId, change)`、`setGrant(workspaceId, connectionId, granted)`。
- どれもオーナーだけが呼べる（`invocation.peer.principal.kind === "owner"`。11.1 と同じ検査）。
- 無い Workspace は `there is no Workspace "<id>"` で断る。

## 10. 段階

1. **第 1 段階**: 2〜6 章と 8・9 章。許可のツールだけが動く。確認のツールは出すが、呼ぶと「Workspace ではまだ承認ができない」と断る。
2. **第 2 段階**: 7 章。確認のツールをセッションの中の承認で動かす。
3. **第 3 段階**: Workspace の `writeFile`（3.3）。添付をファイルに保存するツールを出す。

## 11. テスト

- カタログ: `subjects` が無い・空・不正な値を断る。`"workspace"` と `preparation` / `attachment` / `minimumSpec` / `requires` の組み合わせを断る。
- ストア: Workspace の表の読み書き、消えた Workspace の記録だけを消すこと、表の無い前の保存を開いてもボットの設定がそのまま読めること。
- `when`: 5 章の 3 つの条件。ボットが管理するセッションでも同じに判定すること。サブエージェントは親をたどって判定。たどれないときは偽。投げない。
- 実行: Workspace のアカウントの解決、権限の順、禁止と無効のときに何もしないこと、ボットの台帳と notice に何も書かないこと。
- 承認（第 2 段階）: `allowed-once` のときだけ実行し、`trigger` に snapshot が渡ること。ほかの結果では実行しないこと。
- ファイル（第 3 段階）: サンドボックスのモードごとに、Workspace の中・外への書き込みが DSH の bash と同じ結果になること。拒まれたときに書かず、やり直さないこと。
- 隔離: ボットの Agent に Workspace のツールが見えず、ボットのツールと名前が同じでも登録が衝突しないこと（本物の配線、`test/apply.test.ts`）。
- 動作確認は agent-lab の VM に立てた DSH で行う。

## 12. 未決事項

1. Workspace の `writeFile` の手順（3.3）が、DSH の `ctx.sandbox.confine` と `ctx.subprocess.spawn` で組めるか。第 3 段階の前に、agent-lab の DSH で確かめる。

## 13. 第 1 段階で決めたこと（2026-12-05）

### 13.1 仕様から変えたところ

- **表の名前**: DSH の保存は表の名前を `^[a-z][a-z0-9_]*$` に限る（`dsh-storage` の `UNIT_NAME_RE`）。`workspaceSettings`・`workspacePermissions`・`workspaceGrants` は開くときに断られるので、`workspace_settings`・`workspace_permissions`・`workspace_grants` にした（4 章を直した。Discord の `inquiry_cards` と同じ形）。
- **ログインを使うツール**: `"workspace"` を含むコネクターは `vault: true` のツールを持てない（3.1 に足した）。`run.vault` をボット専用のまま保つため。
- **説明の「確認がいる」**: 5 章に判定の決まりを足した。
- **ボットの側の検査**: `subjects` に `"bot"` を含まないコネクターは、ボットで有効にできず、権限も設定できず、ボットの設定にも並ばない（Workspace の側と同じ形の検査）。

### 13.2 コントラクト（`connector-contract.ts`）

- `BotConnector<A, H>` は 2 つの型の union にした。
  - `BotOnlyConnector<A, H>`: `subjects: ["bot"]`。`preparation`・`attachment`・`minimumSpec`・`requires` を持てる。ツールは `BotConnectorBotRun<A, H>` を受け取る。作るときは `botConnectorTools<A, H>()`。デスクトップとブラウザがこれ。
  - `SharedConnector<H>`: `subjects` は `"bot"` と `"workspace"` の組み合わせ。ボット専用の項目は `never`。ツールは `BotConnectorRun<H>` を受け取る。作るときは `connectorTools<H>()`（`defineConnectorTool` も同じ）。Outline・Proton・Gmail・カレンダーがこれ。
- `RegisteredConnector` は、登録された後のコネクターを 1 つの形で扱うための型。カタログと `bot.connectors()` が使う。
- 実行の文脈: `BotConnectorContext` は `{ subject, settings, files, signal }`。ボット専用の `BotConnectorBotContext` は `subject` をボットに絞り、`environment`（VM の口）を足す。準備・常駐リソース・パネルの stream はこちらを受け取る。`BotConnectorRun<H>` は `trigger`・`caller`・`connection`・`senders` を足し、`BotConnectorBotRun<A, H>` はさらに `attachment`・`vault` を足す。
- `BotConnectorFiles` の `readFile`・`writeFile` は `signal` も受け取る（VM の口と同じ）。ボットでは `files` と `environment` は同じ VM の口。
- ツールの `files: "write"` はカタログが検査し、`ConnectorToolDescriptor.files` として Web UI にも渡す。`ConnectorDescriptor` には `subjects` を足した。
- bot-mail は `writeFileOf(files, path, data)` を足した。`files.writeFile` が無いと「this session cannot save files」で断る。添付を保存する `get_attachment`（Gmail と bot-mail の共通ツール）は `files: "write"`。

### 13.3 Host の部品

- 使い手の型は `shared/connectors.ts` の `ConnectorSubject`（`BotSubject` / `WorkspaceSubject`。`botSubject()`・`workspaceSubject()`・`sameSubject()`）。設定・権限・接続のストア・アカウントは使い手を受け取る。イベントの届け方（`delivery`）、準備、broker はボットの id のまま。
- 接続のストアの依存の名前は `workspaceConnectionGrants`。`workspaceGrants` は設計ルール 56（ボットに許した Workspace の表）が使っているので、別の名前にした。
- `host/session-root.ts`: 親をたどって一番上のセッションを求める。feedback の `bot_feedback` と共通にした。
- `host/workspace-connectors/`
  - `surface.ts`: 出すツール（`offers`）、名前からの行き先（`route`）、`available(workspaceId, name)`（5 章の 2 と 3）。
  - `runner.ts`: `available(agentId, name)`（`when` に使う。投げない）と `call`（6 章）。broker・台帳・notice には依存しない。`exclusive` は Workspace × コネクター × キーで、ボットとは別の `ExclusiveRuns`。
  - `tools.ts`: Host のツールを登録する（設計ルール 34 の例外）。説明か引数が変わったツールだけ登録し直す。
  - `files.ts`: Workspace の `readFile`（DSH の `fs` の `resolve` → `readBytes`、基準は呼んだセッションの作業ディレクトリ）。`files.workspace` もその作業ディレクトリ。`fs` が無いときは「DSH's file system is not available, so the file cannot be read」で断る。
  - `panel.ts`: Remote の中身（13.4）。
- 第 1 段階で確認がいるツールを呼ぶと、何もせずに次の文で断る: `<tool> needs the user's approval before it runs, and approval in Workspace sessions is not available yet, so it did not run. The user can set this tool to Allow for this Workspace in the Workspace's settings in dsh-bots.`
- Workspace が消えたときと起動したときに、設定・権限・割り当ての Workspace の記録を消す（`subjectExists`）。割り当てを外したアカウントの、Workspace のアカウント単位の権限も消える（ボットと同じ掃除）。
- 設計ルール 102 を足した: `workspaceSettings` / `workspacePermissions` に書けるのは `host/connectors/settings.ts` と `permissions.ts` だけ。ルール 48 に `workspaceConnectionGrants` を足した。

### 13.4 Remote `workspaceConnectors`（型は `shared/workspace-connectors.ts`）

- `watch(workspaceId)` → `WorkspaceConnectorsSnapshot`（stream）
- `configure(workspaceId, connectorId, change: WorkspaceConnectorChange)` → `WorkspaceConnectorView`
- `setPermission(workspaceId, change: ConnectorPermissionChange)` → `WorkspaceConnectorView`
- `setGrant(workspaceId, connectionId, granted: boolean)` → `WorkspaceConnectorsSnapshot`
- `WorkspaceConnectorsSnapshot = { workspaceId, title, path, connectors: WorkspaceConnectorView[] }`。並ぶのは `subjects` に `"workspace"` を含むコネクターだけ。
- `WorkspaceConnectorView = { connector: ConnectorDescriptor, enabled, values, permissions: ConnectorToolPermission[], accounts: BotConnectorAccount[], problem?: string }`。`accounts` はその Workspace に割り当てたアカウント。`problem` は使えるアカウントが無いときの理由（英語）。
- `WorkspaceConnectorChange = { enabled, values }`（`events` は断る）。
- どれもオーナーだけ（「only the owner of this DSH manages the connectors of Workspaces」）。無い Workspace は `there is no Workspace "<id>"`。割り当てていないアカウントの権限は「that account is not assigned to this Workspace」で断る。
- ブラウザ側の面は `client/remote.ts` の `WorkspaceConnectorsRemote`（`remote.workspaceConnectors`）。割り当てられるアカウントの一覧は、今までどおり `botConnections.watch()` から読む。

### 13.5 画面（8 章）

- dsh-bots の設定に節「Workspaces」（ja:「ワークスペース」）を足した。並びは「アカウント」の次。Workspace の一覧は `botWorkspaces.watch()` の `workspaces` から読む（Host が DSH から読む一覧で、Remote が確かめる一覧と同じ）。ナビの点は出さない。
- ページは 4 つ。
  1. 一覧: Workspace ごとに 1 行（名前、`meta` にパス、山形）。Feedback の節の Workspace の行と同じ形で、スイッチの代わりに山形で開く。
  2. Workspace のページ: 題は Workspace の名前。グループ「アカウント」（プロバイダごとの行。ボットの設定と同じ部品）、グループ「オン」「オフ」（コネクターごとの行。スイッチと山形）。`subjects` に `"workspace"` を含むコネクターが無ければ、そのことだけを出す。
  3. コネクターのページ: ボットのコネクターのページと同じ部品で、題とスイッチ、グループ「設定」、ツールの権限（ツールごと、アカウントごとの例外）。イベント、送信元ポリシー、準備の行は出さない（ボット専用）。
  4. プロバイダのアカウントのページ: ボットのアカウントのページと同じ部品。アカウントごとのスイッチは「このワークスペースで使う」で、`setGrant` を呼ぶ。
- 保存は、ボットの Connectors の節と同じくその場で保存する（保存のボタンは無い）。文字の欄は入力中だけ、未保存の確認（設定の枠の guard）を持つ。
- 準備状態の表示: オンでアカウントを使うコネクターに、割り当てたアカウントが 1 つも無いときだけ、行の `meta` に「アカウントをつないでください」（`warning`）を出す。コネクターのページでは同じ文の行を出し、押すとそのプロバイダのアカウントのページを開く。状態の pill は出さない。割り当てたアカウントの状態（再ログインが要るなど）は、ボットと同じく行の `meta` のアカウント名の横に出る。
- 権限を許可にするときの確認の文は、ボットの文（「ボットは確認なしで実行します」）ではなく、「このワークスペースのセッションは確認なしで実行します」にした。
- 戻る先: 設定の枠は今まで詳細を 1 段しか持たず、「戻る」は節の先頭に戻った。節が詳細ごとに親のページを返せるようにした（`FrameSection.parentOf`）。コネクターとアカウントのページの「戻る」と Esc は Workspace のページに戻る。親のある詳細では、枠は戻る行を出さず、節が親の名前（Workspace の名前）で戻る行を出す。
- アカウントの追加: ボットの設定と同じにした。Workspace のページからも、OAuth（Google）、managed（Proton）、API キーのアカウントを足せる。サインインの Remote（`botConnections.authorize` / `begin` / `connectCredential`）は、割り当て先をボットの id ではなく使い手（`ConnectorSubject`）で受け取る。Workspace のページは `{ kind: "workspace", workspaceId }` を渡し、足したアカウントはその Workspace に割り当てる。ボットの設定から足したアカウントがそのボットに割り当てられるのと同じ。試行も使い手を覚える（`ConnectionAttemptView.subject`）。使い手の検査は Host の `host/connections/sign-in-request.ts` で行う。呼べるのはオーナーだけで、無い Workspace は `there is no Workspace "<id>"`、無いボットは「the bot does not exist」で断る。
- `files: "write"` のツール（第 3 段階まで Workspace に出さない）も、権限の一覧には並べる。権限を先に決めておけるようにするため。
- 部品の分け方（`client/`）:
  - 使い手に共通の見た目は `ConnectorShown`（`connector`、`enabled`、`values`、`permissions`、`accounts`）。ボットの `BotConnectorView` と Workspace の `WorkspaceConnectorView` のどちらもこの形を満たす。
  - 共通の部品: `settings/ConnectorRow.tsx`、`settings/ConnectorPage.tsx`、`settings/SettingRow.tsx`、`settings/ConnectorTools.tsx`（使い手の種類で確認の文を選ぶ）、`settings/ProviderRows.tsx`、`settings/AccountsPage.tsx`、`accounts/AccountsGroup.tsx`。ボットだけの部分（準備、イベント、送信元、スイッチを止める理由）は、ボットの側が部品に渡す。
  - アカウントの割り当ては `accounts/assignment.ts` の `AccountAssignment`（使い手 `ConnectorSubject`、割り当て済みか、割り当てる口）。ボットは `botAssignment()`、Workspace は `workspace-connectors/view.ts` の `workspaceAssignment()`。Workspace に割り当てたアカウントは、スナップショットの各コネクターの `accounts` から求める（`ConnectionView` にはボットの一覧しか無い）。サインインの割り当て先も、この `subject` をそのまま渡す（`signInSubjectOf()`）。
  - 変更の形: ボットは `connectorChange`（`events` を含む）、Workspace は `workspaceConnectorChange`（`enabled` と `values` だけ）。
  - Workspace の側: `workspace-connectors/model.ts`（Workspace ごとの stream と変更。hub で 1 つの stream を共有する）、`pages.ts`（詳細の名前と親）、`view.ts`、`WorkspaceConnectorsSection.tsx`、登録は `wiring/workspace-connectors.ts`。

### 13.6 使い手ごとの既定の権限（2026-12-05）

- ツールの `permission` を `"allow" | "ask" | "disallow" | { bot, workspace }` に広げた。`{ bot, workspace }` は両方を必ず書き、カタログが登録のときに検査する（片方だけ、知らない値、知らないキー、文字列でもオブジェクトでもない値は断る。足りない方を補完しない）。
- `defaultPermissionFor(permission, kind)` が、その使い手のための既定を返す。既定を読むところはすべてこれを使う: 権限の解決（`host/connectors/permissions.ts` の `effective` と `list`）、Workspace の説明の「確認を求めることがある」（`host/workspace-connectors/surface.ts`）、`ConnectorDescriptor`（`descriptorOf(connector, subject)` がその使い手の値にする）、Web UI の既定の表示と、許可にするときの確認（権限の一覧の `default` と `ConnectorDescriptor` が使い手の値になるので、部品は今までどおり）。
- Outline の `outline_upload_attachment` を `{ bot: "allow", workspace: "ask" }` にした。理由: Workspace の `readFile` は DSH の `read` と同じく Host のどのファイルも読める。許可のままだと、ボットが管理するセッションでプロンプト注入などがあったあと、Host のファイルが承認なしで Outline に上がりうる。
- `bot-connectors.md` の 2 章と 9 章、`bot-connector-outline.md`、Outline の README も同じ内容に直した。
