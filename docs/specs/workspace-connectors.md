# Workspace のコネクター 仕様

> この文書が扱うコネクターと接続の仕組みは、コネクター基盤（`@loutres/dsh-connectors`）に移りました。現在の設計は [connector-platform.md](https://github.com/1outres/dsh-connectors/blob/main/docs/specs/connector-platform.md) を参照してください。この文書は経緯を残すために置いています。

状態: 第 1〜第 3 段階を実装した（2026-12-05、ブランチ `feat/workspace-connectors`）。8 章の画面、承認カードの引数（13.8）、Workspace の `writeFile`（第 3 段階、13.9）も実装した。実装で決めたことは 13 章に書く。

## 目的

ボットに足しているコネクター（Outline、Proton Mail、Gmail、カレンダー、Google ドライブ）を、オーナーが DSH の Workspace で使う普通のセッションでも使えるようにする。
オーナーが「このセッションで Wiki を調べたい」「メールを読みたい」と思ったときに、ボットを経由せずにそのセッションから直接使えるようにする。

## ユーザと決めたこと（2026-12-05）

- 使えるようにする単位は DSH の Workspace。オーナーが Workspace ごとに選ぶ。
- 対象は、アカウントの接続（`connections`）を持つコネクター。今は Outline、Proton Mail、Gmail、カレンダー、Google ドライブ。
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
- **コネクターの検査**: カタログは、`subjects` に `"workspace"` を含むコネクターに `connections` を要求しない。アカウントを持たないコネクターも Workspace で使える。以前は「Workspace 用なのに `connections` が無い」コネクターを登録のときに断っていたが、この検査は外した（13.10）。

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

- 必須項目にする（設計ルールどおり、既定で補わない）。今のコネクターには全部書く: デスクトップ・ブラウザは `["bot"]`、Outline・Proton・Gmail・カレンダー・Google ドライブは `["bot", "workspace"]`。
- `"workspace"` を含めてよいのは、`preparation`・`attachment`・`minimumSpec`・`requires` を持たないコネクターだけ。カタログが登録のときに検査して断る。
- `connections`（アカウント）は持っても持たなくてもよい。持たないコネクターは、アカウントを選ばずに Workspace で使える（13.10）。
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
  1. パスを `ctx.fs.resolve`（基準は呼んだセッションの作業ディレクトリ）と `ctx.fs.processPath` で、実行世界の絶対パスにする。
  2. `ctx.sandboxPolicy.resolve({ session })` で、そのセッションのサンドボックスのモードと根を求める。
  3. 親ディレクトリを作り、目標の隣の一時ファイルに書いて rename する短い `sh` の argv を、モードが `danger-full-access` でなければ `ctx.sandbox.confine(argv, policy, signal)` で包む。パスとモードは argv で渡し、スクリプトの文には入れない。
  4. `ctx.subprocess.spawn` で走らせ、データは stdin にバイト列で渡す（VM の `writeFile` と同じ手順）。
  - サンドボックスが拒めば、DSH のファイルのツールと同じく `[sandbox: file access denied under <mode> mode]` を返す。拒まれた書き込みを別の方法でやり直さない。サンドボックスが使えないときも、包まずには書かない。
  - 包むモード（`read-only` / `workspace-write`）では、目標の正規化したパスが、ポリシーの作業根か追加の書き込み先の外なら書かずに断る。bwrap は `/tmp` を私的な tmpfs に置き換えるので、外に書いてもファイルは残らない。文にはその理由を書く。`danger-full-access` ではこの検査をしない（13.9）。
  - 目標がすでにあって通常のファイルでない（FIFO、ソケット、デバイス。ディレクトリも）なら断る。DSH の `FS_NOT_REGULAR_FILE` と同じ扱い。
  - モードは DSH の `write` ツールに合わせる。呼び出しがモードを渡さなければ、すでにあるファイルはそのモードのまま、新しいファイルは 0600 になる。渡したときはそのモードにする。
  - ランナー（bwrap など）の起動失敗（ENOENT / EACCES）は「サンドボックスがこのホストで使えない」の文にする。時間切れは、`done` が拒否したときや spawn が投げたときにも見る。呼び出しの取り消しは時間切れより優先する。
  - 拒否の合図とランナーの失敗の判定は、DSH の `@deepseek-ai/dsh-sandbox` の `sandboxDenialMarker`・`classifyRunnerFailure`・`matchesSignature`・`isRunnerSpawnFailure` を使う。写しを持たない。
  - ホストに `sh` が無い（`ctx.subprocess.terminalEnvironment()` の `platform` が `posix` でない）ときは、`writeFile` を作らず、`files: "write"` のツールを出さない。Windows のホストがこれにあたる。
  - `sandbox` / `sandboxPolicy` / `subprocess` のどれかが無い DSH でも、同じく `writeFile` を作らない。この決定の詳細は 13.9。
- ファイルを書くことが目的のツール（Gmail の `gmail_get_attachment`、Proton の `get_attachment`、メールを EML か HTML で保存する `save_message`、Outline の文書の添付を保存するツールなど。添付やメールをファイルに保存する）は、定義に `files: "write"` と書く。Workspace では `writeFile` が無い間はそのツールを出さない。ファイルを読むだけのツール（添付を付けた送信、Outline の `outline_upload_attachment`）は出す。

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

1. `snapshot` があれば読む（I/O あり。ボットの Ask と同じ）。読めなければ、その理由を添えてエラーで断る。
2. `preview(args, snapshot)` を作る。形は `broker.ts` と同じ規則（`previewProblem`）で確かめ、オブジェクトでないとき・見出しが空のときはエラーで断る。カードには見出しと引数だけを出す。
3. `approval.request({ agent, toolName, callId, reason, displayReason, signal })` で聞く。
   - `callId` は、そのツール呼び出しの id。
   - `reason`（監査用、英語）: `<connector name> as <account>: <preview title>`。`<account>` はアカウントの名前（`connectionName()`。メールが表示名と同じならメール、違えば `表示名 <メール>`。13.7）。
   - `displayReason`（カードの見出し、en / ja）: 同じ内容を利用者の言語で。ja は `<connector name>（<account> として）: <preview title>`。
   - カードの見出しの下に、そのツール呼び出しの引数が並ぶ。DSH のカードは引数を出さないので、bot-core の Web UI が `callId` から呼び出しを探して出す（13.8）。
4. 結果が `allowed-once` のときだけ、`recheck` → `execute` の順に走らせる。`trigger` は `{ kind: "approval", actionId, approvedAt, snapshot }`。`recheck` が `proceed: false` を返したら実行しない。
   - `actionId` は呼び出しごとに新しく作る id で、台帳には書かない。`approval.request` が答えを返した後に、`callId` と `reason` と結果（答えられなかったときはエラー）を一緒にログに出す（`approval/asked` と `approval/decided` の監査記録と結びつけるため）。
   - カードを開いている間に設定が変わることがある。答えを受けたら、5 章の 1〜3 の条件をもう一度確かめる。呼んだセッションの Workspace が変わっていれば、5 章の 1 から確かめ直し、「今は使えない」の文で断る。
   - アカウントは、確認を求めたときに選んだ接続のまま使う（`accounts.pinned`。ボットの broker と同じ）。その接続が Workspace に割り当てられていない、または使えない状態なら実行しない。
   - ツールは名前でカタログから引き直し、無くなったか、別の登録に変わっていれば実行しない。
   - 答えを受けた後に呼び出しが取り消されていれば（`signal.throwIfAborted()`）、`exclusive` の無いツールも含めて実行しない。
   - 実行は `exclusive` の直列化の中。承認を待つ間は直列化しない。
5. `rejected` / `cancelled` / `unavailable` は、何もせずにその理由を普通の結果としてモデルに返す（`data: { status: "not-run", reason: <結果> }`）。
   - `rejected`: `<tool> did not run: it needs the user's approval, and the user did not give it. Approval prompts may be turned off in this session.`
   - `cancelled`: `<tool> did not run: the question for the user's approval was withdrawn before they answered.`
   - `unavailable`: `<tool> did not run: DeepSeek Harness could not ask the user for approval, and <tool> never runs without the user's approval.`

- 承認の確認が無効なセッション（ポリシー `never`）では、DSH が確認を出さずに `rejected` を返す。確認がいるツールは呼べるが、必ず断られる。
- 承認はターンの間だけ有効（DSH の決まり）。ターンが止まれば取り下げられ（`cancelled`）、実行しない。
- プレビューの項目と本文はカードに出さない（ユーザと決めたこと）。見出しの文と、見出しの下に並ぶ引数で判断してもらう（13.8）。
- ボットが管理するセッションでの承認も、DSH の決まりどおりオーナーが Web UI で答える（bot-managed-sessions.md 10.6）。Main は答えられない。
- DSH に承認のサービスが無いときは、何もせずに `<tool> needs the user's approval before it runs, but this DeepSeek Harness has no approval service, so it did not run.` で断る。承認なしで走らせる道は作らない。
- 承認のサービスが答えを返せないとき（ターンが開いていない、監査の記録を書けない）は、`<tool> could not ask the user for approval: <理由>` で断る。

## 8. 画面

- dsh-bots の設定に「ワークスペース」の節を足す。DSH の Workspace を一覧にし、Workspace ごとのページで次を変えられる。
  - コネクターごとの有効化（`subjects` に `"workspace"` を含むものだけ並べる）。
  - プロバイダごとのアカウントの割り当て（ボットの設定のアカウント欄と同じ部品）。
  - ツールごとの権限（ボットの設定と同じ部品。既定が確認 / 禁止のツールを許可にするときだけ確認を挟む）。
- 準備状態の表示は、アカウントが無いときの「アカウントをつないでください」だけ（準備も VM も無い）。
- 部品は使い手を受け取る形にして、ボットと Workspace で同じものを使う。
- 画面の形は 13.5 に書く。

## 9. Remote

- `workspaceConnectors` サービスを足す: `watch(workspaceId)`、`watchTools()`、`configure(workspaceId, connectorId, change)`、`setPermission(workspaceId, change)`、`setGrant(workspaceId, connectionId, granted)`。
- `watchTools()` は、Workspace に出しているコネクターのツールの名前を流す。承認カードに引数を出すかどうかを、Web UI がこれで決める（13.8）。
- どれもオーナーだけが呼べる（`invocation.peer.principal.kind === "owner"`。11.1 と同じ検査）。
- 無い Workspace は `there is no Workspace "<id>"` で断る。

## 10. 段階

1. **第 1 段階**: 2〜6 章と 8・9 章。許可のツールだけが動く。確認のツールは出すが、呼ぶと「Workspace ではまだ承認ができない」と断る（第 2 段階で置き換えた）。
2. **第 2 段階**: 7 章。確認のツールをセッションの中の承認で動かす。
3. **第 3 段階**: Workspace の `writeFile`（3.3、13.9）。添付をファイルに保存するツールを、`writeFile` がある Workspace のセッションに出す。実装した（2026-12-05）。

## 11. テスト

- カタログ: `subjects` が無い・空・不正な値を断る。`"workspace"` と `preparation` / `attachment` / `minimumSpec` / `requires` の組み合わせを断る。
- ストア: Workspace の表の読み書き、消えた Workspace の記録だけを消すこと、表の無い前の保存を開いてもボットの設定がそのまま読めること。
- `when`: 5 章の 3 つの条件。ボットが管理するセッションでも同じに判定すること。サブエージェントは親をたどって判定。たどれないときは偽。投げない。
- 実行: Workspace のアカウントの解決、権限の順、禁止と無効のときに何もしないこと、ボットの台帳と notice に何も書かないこと。
- 承認（第 2 段階）: 4 つの結果のそれぞれ。`allowed-once` のときだけ実行し、`trigger` に snapshot が渡ること。snapshot が `recheck` と `execute` の両方に届くこと。`recheck` が `proceed: false` を返したら実行しないこと。承認を待つ間に権限かコネクターが変わったら実行しないこと。待つ間に Workspace・割り当てたアカウント・カタログの登録が変わったら実行しないこと。答えの後に取り消されたら実行しないこと。待つ間に `exclusive` の直列化を取らないこと。断った呼び出しをもう一度呼ぶと新しい `actionId` で聞き直すこと。`callId` が呼び出しごとに承認へ届くこと。プレビューがオブジェクトでないときに TypeError にならないこと。台帳と notice に何も書かないこと。承認のサービスが無いときに断ること。`reason` と `displayReason` にコネクター名とアカウントのメールが入ること。本物の配線（`test/apply.test.ts`）。
- 承認カードの引数（13.8）: Workspace のコネクターのツールの呼び出しにだけ引数が並ぶこと。`account` が先頭に来ること。値が HTML として解釈されないこと。長い値が折りたたまれること。`run_code` の中から呼んだ呼び出しでも引数が並ぶこと。それ以外の呼び出しでは DSH の `ApprovalCommand` と同じものが出ること（DSH のソースを読み込んで突き合わせる）。`watchTools()` がオーナーだけに名前を流すこと。
- ファイル（第 3 段階）: 偽のサンドボックスとプロセスで、包む argv（パスとモードは argv に置き、スクリプトの文には入れない）、`confine` が返した argv をそのまま spawn すること、stdin のバイト列、終了コード、拒否の文（モード入り）、ランナーの失敗（`allowedExitCodes` と `informationalLines` を含む）、ランナーの起動失敗（ENOENT / EACCES）、時間切れ（終了コード・`done` の拒否・spawn の例外のそれぞれ）、取り消しが時間切れより優先すること、入力の stream が無いときに未処理の拒否を残さないこと、サービスか `sh` が無いときに書かないこと、`danger-full-access` で包まないこと。作業根の外を断ること（正規化したパスで見ること、追加の書き込み先を許すこと）。生成した `sh` のスクリプトをローカルの一時ディレクトリで走らせ、一時ファイル + rename、親ディレクトリの作成、空白・引用符・先頭のハイフン・改行・シェルの記号を含む名前、モード（新しいファイルは 0600、すでにあるファイルはそのモードのまま、指定したモード）、ディレクトリと FIFO を断ること、`mktemp` の後で失敗しても一時ファイルを残さないこと。`files.writeFile` のパスの解決（作業ディレクトリ基準、絶対パスはそのまま、モードと signal を渡すこと）。`files: "write"` のツールが `writeFile` の有無で出る / 出ないこと、後から使えるようになったときに登録し直すこと、`sh` の無いホストで出ないこと、サービスが現れて消えるとツールが付いて消えること。本物の配線で 1 回書き込むこと（`test/apply.test.ts`。偽の `sandboxPolicy.resolve` と、成功する偽の `subprocess`）。
- 隔離: ボットの Agent に Workspace のツールが見えず、ボットのツールと名前が同じでも登録が衝突しないこと（本物の配線、`test/apply.test.ts`）。
- 動作確認は agent-lab の VM に立てた DSH で行う。

## 13. 実装で決めたこと（2026-12-05）

### 13.1 仕様から変えたところ

- **表の名前**: DSH の保存は表の名前を `^[a-z][a-z0-9_]*$` に限る（`dsh-storage` の `UNIT_NAME_RE`）。`workspaceSettings`・`workspacePermissions`・`workspaceGrants` は開くときに断られるので、`workspace_settings`・`workspace_permissions`・`workspace_grants` にした（4 章を直した。Discord の `inquiry_cards` と同じ形）。
- **ログインを使うツール**: `"workspace"` を含むコネクターは `vault: true` のツールを持てない（3.1 に足した）。`run.vault` をボット専用のまま保つため。
- **説明の「確認がいる」**: 5 章に判定の決まりを足した。
- **ボットの側の検査**: `subjects` に `"bot"` を含まないコネクターは、ボットで有効にできず、権限も設定できず、ボットの設定にも並ばない（Workspace の側と同じ形の検査）。

### 13.2 コントラクト（`connector-contract.ts`）

- `BotConnector<A, H>` は 2 つの型の union にした。
  - `BotOnlyConnector<A, H>`: `subjects: ["bot"]`。`preparation`・`attachment`・`minimumSpec`・`requires` を持てる。ツールは `BotConnectorBotRun<A, H>` を受け取る。作るときは `botConnectorTools<A, H>()`。デスクトップとブラウザがこれ。
  - `SharedConnector<H>`: `subjects` は `"bot"` と `"workspace"` の組み合わせ。ボット専用の項目は `never`。ツールは `BotConnectorRun<H>` を受け取る。作るときは `connectorTools<H>()`（`defineConnectorTool` も同じ）。Outline・Proton・Gmail・カレンダー・Google ドライブがこれ。
- `RegisteredConnector` は、登録された後のコネクターを 1 つの形で扱うための型。カタログと `bot.connectors()` が使う。
- 実行の文脈: `BotConnectorContext` は `{ subject, settings, files, signal }`。ボット専用の `BotConnectorBotContext` は `subject` をボットに絞り、`environment`（VM の口）を足す。準備・常駐リソース・パネルの stream はこちらを受け取る。`BotConnectorRun<H>` は `trigger`・`caller`・`connection`・`senders` を足し、`BotConnectorBotRun<A, H>` はさらに `attachment`・`vault` を足す。
- `BotConnectorFiles` の `readFile`・`writeFile` は `signal` も受け取る（VM の口と同じ）。ボットでは `files` と `environment` は同じ VM の口。
- ツールの `files: "write"` はカタログが検査し、`ConnectorToolDescriptor.files` として Web UI にも渡す。`ConnectorDescriptor` には `subjects` を足した。
- bot-mail は `writeFileOf(files, path, data)` を足した。`files.writeFile` が無いと「this session cannot save files」で断る。添付を保存する `get_attachment`（Gmail と bot-mail の共通ツール）、メールを保存する `save_message`（同じく共通）、Google ドライブのファイルを保存する `gdrive_save_file` は `files: "write"`。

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
- 第 1 段階では、確認がいるツールを呼ぶと何もせずに「Workspace ではまだ承認ができない」と断った（第 2 段階で 7 章の承認に置き換えた。13.7）。
- Workspace が消えたときと起動したときに、設定・権限・割り当ての Workspace の記録を消す（`subjectExists`）。割り当てを外したアカウントの、Workspace のアカウント単位の権限も消える（ボットと同じ掃除）。
- 設計ルール 102 を足した: `workspaceSettings` / `workspacePermissions` に書けるのは `host/connectors/settings.ts` と `permissions.ts` だけ。ルール 48 に `workspaceConnectionGrants` を足した。

### 13.4 Remote `workspaceConnectors`（型は `shared/workspace-connectors.ts`）

- `watch(workspaceId)` → `WorkspaceConnectorsSnapshot`（stream）
- `configure(workspaceId, connectorId, change: WorkspaceConnectorChange)` → `WorkspaceConnectorView`
- `setPermission(workspaceId, change: ConnectorPermissionChange)` → `WorkspaceConnectorView`
- `setGrant(workspaceId, connectionId, granted: boolean)` → `WorkspaceConnectorsSnapshot`
- `watchTools()` → `WorkspaceConnectorToolsSnapshot = { tools: string[] }`（stream。13.8）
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

### 13.7 第 2 段階で決めたこと（2026-12-05）

- **承認の口**: `host/workspace-connectors/approval.ts` の `WorkspaceApprovals`（`request(request): Promise<DshApprovalOutcome>`）。この機能が必ず渡す `agent`・`toolName`・`callId`・`reason`・`displayReason`・`signal` を必須にした独自の型で、`callId` は普通の文字列。
- **DSH のサービスへの橋**: `createWorkspaceApprovals(service)` が、上の型の要求を DSH の `ApprovalRequest` に直して渡す。`callId` には `@deepseek-ai/dsh-llm/brand` の `ToolCallId()` でブランドを付ける。`WorkspaceApprovalService` は DSH の `ApprovalRequest` と `ApprovalOutcome` で形を書き、`index.ts` の `services.approval` もこの型にした。キャストだけで済ませず、DSH の形が変わればコンパイルで分かる。
- **サービスの有無**: `approval` は第 1 段階から `inject` に入っているので、ふつうは必ずある。それでも無い場合に走らせないよう、`createWorkspaceAsk` の依存は `approvals: WorkspaceApprovals | undefined` とし、`undefined` のときは承認がいるツールを断る。テストではこの道を通す。
- **部品の分け方**: 承認のやり取りは `host/workspace-connectors/ask.ts`（`createWorkspaceAsk`）。`runner.ts` は権限を見て、確認なら `ask` を呼び、`allowed-once` のときだけ実行する。文は `texts.ts`（`approvalReason`・`approvalDisplayReason`・`approvalRefusedReply`・`approvalMissing`）。ツールは `tools.ts` が呼び出しの Agent と `callId` を runner に渡す。
- **`callId`**: `tools.ts` が `exec.callId`（そのツール呼び出しの id）を渡す。DSH の bash と同じ選び方。
- **アカウントの名前**: `connectionName(connection)` を使う。ツールの断りの文に出る名前と同じで、メールが表示名と同じならメール、違えば `表示名 <メール>` になる。
- **`actionId`**: `index.ts` が渡す `newId`（`randomUUID()`）。DSH は自分の要求 id を返さないので、`callId` と `reason` と一緒にログ（`ctx.logger.info`）に出す（出し方は下の「ログ」）。これで `approval/asked` の監査記録と結び付けられる。
- **承認の後の確かめ直し**: カードを開いている間に設定が変わることがあるので、`allowed-once` の後にもう一度確かめる。呼んだ Agent から Workspace を引き直し（5 章の 1）、コネクターが有効か（5 章の 2）、権限があるか（5 章の 3）を見る。Workspace が変わっていれば「今は使えない」の文で断る。
- **アカウントの固定**: 確認を求めたときに選んだ接続を覚えておき、承認の後もその接続をそのまま使う（`accounts.pinned(…, connection.id)`）。アカウントの引数を引き直さないので、待つ間に同じメールの別の接続が増えても、そちらでは走らない。割り当てが消えたか使えない状態なら断る（ボットの broker が `action.connectionId` で固定するのと同じ）。
- **ツールの引き直し**: 承認の後に、ツールを名前でカタログから引き直す。無くなったか、登録し直されて別のオブジェクトになっていれば断る。引数とプレビューを確かめたときのツールと、走らせるツールを同じにするため。
- **取り消し**: 答えを受けた後に呼び出しが取り消されていれば、`exclusive` の無いツールも含めて実行しない（`signal.throwIfAborted()`）。
- **ログ**: 承認のログは `approval.request` が返った後に、`actionId`・`callId`・`reason` と結果（`allowed-once` などの答え、またはエラー）を 1 行で出す。DSH の `approval/asked` と `approval/decided` の組と結びつけられる。
- **断り方**: `rejected` / `cancelled` / `unavailable` は普通の結果として返す（`data: { status: "not-run", reason }`）。承認のサービスが無いときと、サービスが答えを返せないときはエラーにする。どちらも利用者の判断ではなく、承認の仕組みの問題なので、何も走らせずにエラーで伝える。
- **プレビューの検査**: `broker.ts` の `previewProblem` を `host/connectors/preview.ts` に移し、ボットと Workspace の両方が同じ検査を使う。オブジェクトでないときは「the preview is not an object」にツール名を添えて断る。前は Workspace の側で見出しだけを見ていたので、`null` を返されると TypeError になっていた。ボットの動きは変えていない。
- **設計ルール**: ルール 39 の例外と理由の文を第 2 段階に合わせて直した（runner は、許可の呼び出しか、セッションで承認された呼び出しだけを走らせる）。
- **変えないもの**: ボットの台帳（`actions`）、notice、Web のトレイ、Discord には何も書かない。テストで確かめる。

### 13.8 承認カードの引数（2026-12-05）

- **DSH の作り**: DSH の承認カード（`dsh-client-ui-approval` の `ApprovalCard.tsx`）は、要求に `callId` があるときだけ、見出しの下に子のスロット `conversation.approval.detail`（owner は `{ callId }`）を描く。このスロットに入っているのは DSH の Chat の `ApprovalCommand` だけで、シェルのコマンド（`bash` の `command`、`terminal_send` の `text`）しか出さない。
- **スロットの制約**: `conversation.approval.detail` は `single` のスロットで、`select` を持たない。描かれるのは、優先度の値が一番小さい登録 1 つだけ。そのため「Workspace のツールのときだけ足す」という入れ方はできず、bot-core が登録すると、すべての承認カードの detail が bot-core のものになる。
- **選んだ形**: bot-core は優先度 `-1`（`APPROVAL_DETAIL_PRIORITY`。Chat の登録は既定の 0）で登録し、次のように描き分ける。
  1. 呼び出しが Workspace のコネクターのツールなら、引数の一覧を出す。
  2. それ以外なら、DSH の `ApprovalCommand` と同じものを出す。`commandOf` と、親の呼び出しだけを探す処理を `client/dsh/approval-command.ts` に写した。写したもとの DSH のソースは `upstream.ts` でハッシュを固定し、テストで DSH の `ApprovalCommand` と出力を突き合わせる。シェルの承認とほかのツールの承認の見た目は変わらない。
  - 別のプラグインが -1 より小さい優先度で登録すれば、そちらが描かれて引数は出ない（DSH の決まりどおり）。
  - 別のプラグインがすでに -1 で登録していると、DSH は bot-core の登録を断る。そのときはエラーをコンソールに出し、DSH の detail をそのまま残す。ほかの登録は止めない。
- **呼び出しの探し方**: owner の `callId` で、Chat のスナップショット（`useChat`）からその呼び出しを探す。DSH の `ApprovalCommand` は親の呼び出しだけを見るが、bot-core は `run_code` の中から呼んだ呼び出し（`subCalls`）もたどる。実行中（`phase: "start"`）の呼び出しの `argsRaw` を JSON として読む。読み込んだ範囲に呼び出しが無いとき、JSON として読めないとき、オブジェクトでないときは何も出さない。
- **ツールの見分け方**: 名前の接頭辞では見分けない。Host が `workspaceConnectors.watchTools()` で、Workspace に出しているコネクターのツールの名前を流す。`surface.offers()` のうち行き先が `connector` のものだけで、`<connector>_accounts` は承認を求めないので含めない。Web UI は、この名前の集まりに呼び出しの名前があるときだけ引数を出す。名前を受け取る前と受け取れないとき（オーナーでない、Remote が無い）は、DSH と同じものを出す。`watchTools()` を呼べるのはオーナーだけ（9 章と同じ検査）。
- **見た目**: 見出しの下に、左に引数の名前、右に値を並べる（`dl`）。`account` を先頭にし、残りは呼び出しの順。値は、文字列ならそのまま、それ以外は整形した JSON にする。値はすべて文字として描き、HTML や Markdown として解釈しない。4 行か 200 文字を超える値は折りたたみ、「全文を表示」「折りたたむ」のボタンで開閉する（ボットのトレイと同じ文言の鍵を使う。一覧の名前も同じく「引数」）。一覧はカードの `.command` の中に入るので、DSH のコマンドと同じ等幅の字と色を受け継ぐ。ボタンは `button` なので、カードの中の Enter（許可）とぶつからない。
- **部品**（`client/`）: `workspace-connectors/tools.ts`（名前の stream）、`workspace-connectors/approval-call.ts`（呼び出しを探し、引数を並べる。React を使わない）、`workspace-connectors/ApprovalArguments.tsx`、`workspace-connectors/ApprovalDetail.tsx`、登録は `wiring/approval-detail.ts`。DSH の型は、使う分だけを `dsh/approval.ts` に書いた。折りたたみは `text-fold.ts` の `foldText` にまとめ、トレイの `foldBody` もこれを使う。`ACCOUNT_ARGUMENT` は Host と Web UI の両方が使うので、`shared/connectors.ts` に移した。
- **確かめていないこと**: 本物の DSH の画面での表示。agent-lab の VM の DSH で確かめる。

### 13.9 第 3 段階で決めたこと（2026-12-05）

- **書く道**: Workspace の `writeFile` は、DSH の bash と同じ部品を順に使う。
  1. `host/workspace-connectors/files.ts` が、パスを `ctx.fs.resolve` で絶対パスにする（基準は呼んだセッションの作業ディレクトリ。`readFile` と同じ）。`~` も DSH の `read` と同じに展開される。`ctx.fs.processPath` で実行世界の絶対パスを取る。
  2. `host/workspace-connectors/write.ts` の `createWorkspaceWriting` が、`ctx.sandboxPolicy.resolve({ session })` でそのセッションのポリシーを求める。
  3. `sh -c <スクリプト> sh <絶対パス> <8 進のモード>` の argv を作る（モードの指定が無ければ最後は空）。モードが `danger-full-access` でなければ `ctx.sandbox.confine(argv, policy, signal)` で包む。
  4. `ctx.subprocess.spawn` で走らせ、データは `stdin: "pipe"` にバイト列で書いて閉じる。`{ data }` は文字列なので使わない（バイト列が壊れるため）。stdout と stderr は 4 KiB まで集める。
- **スクリプト**: `set -eu`。`$1` を目標、`$2` をモード（空なら指定なし）として受ける。`dirname` で親を取り、`mkdir -p` で作る（DSH の `write` ツールも親を作る）。目標がすでにあって通常のファイルでなければ、`cannot write <path>: not a regular file` で断る（ディレクトリ、FIFO、ソケット、デバイス）。目標の隣に `mktemp -- "$dir/.dsh-connector.XXXXXX"` で一時ファイルを作り、`cat >` で stdin を書く。モードの指定があればそのモードに、無ければ目標の今のモードに `chmod` してから `mv -f` で置き換える。失敗したら `trap` で一時ファイルを消す。パスとモードは argv で渡し、スクリプトの文には入れない。
- **拒否と失敗**: 包んだ実行が失敗したら、まずランナーの失敗（`runnerFailureRules`。`allowedExitCodes` と `informationalLines` を含む）を見て、`the sandbox is not available on this host, so <path> was not written: <理由>` で断る。次に拒否の合図（`denialSignatures`）を見て、DSH のファイルのツールと同じ `[sandbox: file access denied under <mode> mode]` を返す。どちらでもない失敗は、終了コードと stderr を添えた `writing <path> failed (...)`。`confine` が失敗したときは、何も書かずに `the sandbox could not start the write, so <path> was not written: <理由>`。どの道でも、包まずに書き直さない。`enforcement` が `partial` でも、DSH の bash と同じく走らせる（断らない）。
- **失敗の判定は DSH から借りる**: 拒否の合図は `sandboxDenialMarker`、ランナーの失敗は `classifyRunnerFailure`、拒否の照合は `matchesSignature`、ランナーの起動失敗は `isRunnerSpawnFailure`。どれも `@deepseek-ai/dsh-sandbox`（0.2.2-rc.5）から読み、写しを持たない。このパッケージを `peerDependencies` と `devDependencies` に足した。DSH の分類が変われば、こちらのテストが落ちる。
- **ランナーの起動失敗**: 包んだ実行の `argv[0]`（ランナー）の ENOENT / EACCES は、stderr の署名ではなく `isRunnerSpawnFailure` で見分け、ランナーの失敗と同じ文で断る。作業ディレクトリが使えることを確かめたうえで、エラーの `path` か `syscall` が `argv[0]` を指すときだけランナーの失敗とする（DSH の bash と同じ）。
- **取り消しと時間切れ**: 待ちは 60 秒（VM の `writeFile` と同じ）。呼び出しの `signal` と `AbortSignal.any` でまとめる。呼び出しが取り消されたら、その理由（AbortError）を投げる。時間切れは、終了コードを見るときだけでなく、`done` が拒否したとき、spawn が投げたとき、`confine` が投げたときにも見る。呼び出しの取り消しは時間切れより優先する。
- **サービスの受け取り**: bot-core は `ctx.inject(["sandbox"], …)` と `ctx.inject(["subprocess"], …)` で、あるときだけ受け取る（`fs` と同じ形）。`sandboxPolicy` はもともと bot-core の `inject` にあり必ずあるので、`resolve` を `HostServices` の型に足した。`sandbox` か `subprocess` が無い DSH では `available()` が偽になり、`writeFile` を作らず、`files: "write"` のツールを出さない。
- **sh の無いホスト**: `subprocess` を受け取ったら `terminalEnvironment()` を 1 回呼び、その `platform` を覚える。`posix` でなければ `available()` を偽にし、`files: "write"` のツールを出さない。Windows のホストでは `sh` が無いので、ツール自体を出さない。答えが返るまでは偽（出さない）。
- **DSH の型で受ける**: サンドボックスのポリシーは `SandboxExecutionPolicy`、包んだ argv は `ConfinedArgv`、spawn の仕様は `SubprocessSpawnSpec`、プロセスは `SubprocessHandle` の形（`stdin`・`collected`・`done`・`terminate`）で受ける。bot-core が持つのは、その一部だけを写した小さな型（`WorkspaceSandbox`・`WorkspaceProcesses`）で、本物のサービスをそのまま渡せることをコンパイラが確かめる。`as unknown as` では受け取らない。
- **ツールの出し方**: `surface.offers()` が `canWriteFiles()` を見て、`files: "write"` のツールを出すか決める。サービスが後から付いた / 消えたときは、`workspaceWrites` の変化を surface の `subscribe` に流して、ツールを登録し直す（13.8 の `watchTools()` も同じ並びを流す）。権限の既定はコネクターの宣言のまま。サンドボックスは、書ける場所だけを制限する（bash と同じ）。
- **ポリシーの根**: サンドボックスの根は `sandboxPolicy.resolve` が返すセッションの `header.cwd` で、DSH の bash と同じ。途中で `cd` しても根は変わらない。パスの基準は `workingDirectory.get` の作業ディレクトリで、`readFile` と同じ。
- **モード**: DSH の `write` ツールに合わせた。モードの指定が無ければ、新しいファイルは 0600、すでにあるファイルはそのモードのまま。呼び出しがモードを渡したときは、そのモードにする（契約の `mode`）。前の実装は指定が無いと 0644 にしていたので、直した。
- **書ける場所（DSH の `write` ツールとの意図的な違い）**: 包んだモードでは、目標の正規化したパスが、ポリシーの作業根か `additionalWritableRoots` の外なら、何も書かずに断る。bwrap は `/tmp` を私的な tmpfs に置き換えるので、そこへの書き込みは成功したように見えて残らない。DSH の `write` ツールは fs の側で書くので `/tmp` にも書けるが、bot-core は包んだコマンドで書くため、残らない書き込みを作らない方を選んだ。断る文には、ファイルが残らないことを書く。`danger-full-access` は今までどおりで、この検査をしない。比較は `canonicalPath` を通したパスで行う（`/tmp` と `/private/tmp` のような別名を同じに見るため）。
- **通常のファイルでない目標**: 目標がすでにあって通常のファイルでない（ディレクトリ、FIFO、ソケット、デバイス）なら断る。DSH の `FS_NOT_REGULAR_FILE` と同じ扱いで、書き込みの前にスクリプトが確かめる。
- **確かめていないこと**: agent-lab の VM に立てた DSH での、bubblewrap / Landlock の下での拒否の文と、`danger-full-access` での書き込み。スクリプトは GNU の `mktemp` と `stat` を使う（Linux のホストが前提。macOS の BSD の道具では動かない）。Windows のホストではツールを出さない。

### 13.10 アカウントを持たないコネクターを Workspace で使う（2026-12-09）

- **変えたこと**: カタログは、`subjects` に `"workspace"` を含むコネクターに `connections` を要求しなくなった。前は「Workspace はアカウントを使う」という理由で断っていた。この決まりは第 1 段階の範囲を表しただけで、安全のためのものではなかった。
- **使えるもの**: アカウントを持たないコネクターも、Workspace で有効にでき、ツールごとの権限を決められ、ツールをセッションに出せて、呼べる。
- **アカウントの扱い**: ツールの引数に `account` は無く、`<connector>_accounts` も出ない。アカウントごとの権限も無いので、権限は Workspace × コネクター × ツールで決める。
- **画面**: 「アカウントをつないでください」は、`connections` を持つコネクターにだけ出す。持たないコネクターでは出さない。
- **承認**: 確認がいるツールも、アカウントの名前を出さない見出しで承認を求める。
