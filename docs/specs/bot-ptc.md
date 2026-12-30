# ボットのツールの実行方式（native / PTC） 仕様

状態: 実装済み（`feat/bot-ptc`）。実装で確定したことは末尾の「11. 実装で確定したこと」に書いた。

## 目的

- ボットごとに、ツールをどう呼ぶかを選べるようにする。
  - **native**（既定）: 今と同じ。モデルは各ツールを直接呼ぶ。
  - **PTC**（Programmatic Tool Calling）: モデルが直接呼べるのは `run_code` だけ。モデルは TypeScript のプログラムを書き、プログラムの中から `tools.<名前>(…)` でツールを呼ぶ。プログラムはボットの VM の中で動く。
- 選ぶのはボットのオーナー。Web UI のボットの設定と、ボット自身の `bot_settings`（オーナーの承認つき）から変えられる。
- fallback は無い。環境が PTC を出せないとき、PTC のボットを native で動かすことはしない。合成の問題として返し、ボットのプリセットは登録しない。

## 範囲

- 含める: DSH の `run_code`（`@deepseek-ai/dsh-tool-executor-ptc`）と、その実行環境（`@deepseek-ai/dsh-ptc-runtime-node`。実行モードは DSH の scoped REPL）。
- 含めない: workflow（`dsh-workflow-ptc`、`dsh-tool-workflow`）、PTC の設定値（タイムアウトなど）を画面に出すこと。

## 前提（DSH 0.2.2-rc.5 で確かめたこと）

- Host の DSH は dsh-base で `tool-executor-native` をルートに持ち、`tool-executor-ptc` は無効。DSH 同梱の `ptc` プリセットはプリセットの中に `tool-executor-ptc` の行を置くだけで PTC になる。`tools.setExecutor` はその行の scope（プリセット）に登録し、Agent には最も近い scope の executor が選ばれる。1 つの scope に executor は 1 つ（2 つ目は例外になる）。
- **scoped の executor が一度も登録されていないと、ルートの native が選ばれる**（`dsh-tools` の `selectExecutor`）。登録の後に外れたときは native に戻らない（「使えない」になる）。だから PTC の行が inject 待ちのまま止まると、気づかないうちに native で動く。これを防ぐのは「5. 隔離」。
- `tool-executor-ptc` は `tools`、`systemPrompt`、`ptcRuntime` を inject する。`run_code` は Agent の作業ディレクトリを `workingDirectory.ensure` で決める（ボットのセッションでは bot-core が VM の中で答える）。
- `ptc-runtime-node` は `fs`、`subprocess`、`sandbox`、`sandboxPolicy` を inject する。ポリシーが `danger-full-access` のときは `sandbox.confine` を呼ばない（`src/worker.ts`）。プロセスは `subprocess.spawn` で `[launch.executable, "--experimental-vm-modules", launch.bootstrapPath, maxMessageBytes]` を起動し、制御は `stdio.control: "pipe"` の通り道で行う。
- `ptc-runtime-node` の `sandboxMode` は `sandboxPolicy.defaultMode`。これが undefined でないと、`run_code` は `sandbox_permissions` と `justification` を引数に出す。
- `dsh-ssh` の helper は hello で `bootstrapPath` を受け取ると、その場で `readFileSync` して sha256 を返す。**ファイルが無いと hello が失敗し、SSH の接続そのものが使えなくなる。**
- PTC の入れ子の呼び出しは、ツールの登録（`tools.restrict`）、pre-execute、guard、承認を native と同じ道で通る。入れ子の呼び出しは `ToolExecution.parent` を持つ。
- 動いている Agent は、始めたときのプリセットの版のまま（docs/specs/bot-web.md「決めたこと」1）。Main は DSH を再起動するまで今の版で動く。

spike（`packages/dsh-bots/test/vm/` で、bot-vm の `ssh`・dsh-ssh の本物の helper・`dsh-subprocess-ssh` の上で `NodePtcRuntime` を動かした）: `stdio.control: "pipe"` は SSH の helper を通っても動き、binding の呼び出しと戻り値、`console.log`、cwd（ボットの workspace）が返った。結果の `sandbox` は `{ mode: "danger-full-access", denied: false }`。

## 1. 設定の値（`src/shared/tool-execution.ts`）

```ts
const BOT_TOOL_EXECUTIONS = ["native", "ptc"] as const
type BotToolExecution = (typeof BOT_TOOL_EXECUTIONS)[number]
const DEFAULT_TOOL_EXECUTION: BotToolExecution = "native"
function parseToolExecution(value: unknown): BotToolExecution // 知らない値は Error
```

## 2. 保存

- ボットのレコード（storage domain `dsh_bots`、表 `bots`）に `toolExecution` を足す。テンプレートと overlay と同じく、プリセットの合成の入力だから。書くのは `host/registry.ts` だけ（設計ルール 6 のまま）。
- スキーマでは optional（前の版のレコードに無いため。版は上げない）。起動時、何かがボットを読む前に、`toolExecution` の無いレコードに `"native"` を書く（`host/registry.ts` の `migrateToolExecutions(table)`。タイムゾーンの移行と同じく、レコードを読む前に一度だけ行う）。新しいボットは作るときに `"native"` を書く。
- 読み手は値が無ければ例外を投げる（既定値で代用しない。補うのは起動時の移行だけ）。

## 3. コントラクト

### 環境（`src/contract.ts`）

```ts
interface BotEnvironmentBot {
  readonly id: string
  readonly name: string
  readonly toolExecution: BotToolExecution // 足す
}

interface BotEnvironment {
  readonly toolExecutions: readonly BotToolExecution[] // 足す: rows と ensure が支える方式
  ensure(target: BotEnvironmentTarget, options?: EnsureOptions): Promise<void> // target は toolExecution を持つ
  rows(bot: BotEnvironmentBot): readonly PluginRow[] // bot.toolExecution に合った行
  // ほかは今のまま
}
```

- `rows(bot)` は、その方式でボットの道具が動く行を返す。PTC なら、グループの中で `ptcRuntime` を出す行も環境が入れる（bot-core は環境の中身を知らない）。
- `ensure(target)` は `target.toolExecution` の方式でボットが動けるところまで環境を用意する。用意できなければ理由を付けて reject する。
- `toolExecutions` に無い方式は、合成の問題になる（「4.」）。

### プリセット（`Bot`）

```ts
interface BotPresetChange {
  readonly template?: string
  readonly overlay?: BotOverlay
  readonly toolExecution?: BotToolExecution // 足す
}
```

- `configurePreset(botId, { toolExecution })` がこの設定を変える唯一の道。Web UI の保存（Remote）、`bot_settings`、ほかのプラグインのどれもここを通る。
- 書き込みは、ボットの書き込みキューの中（`configurePreset`）で次の順に行う。
  1. 合成を確かめる（今の `configurePreset` と同じ。合成できなければ何も保存しない）。
  2. 方式を **PTC に変える** ときだけ、新しい target で環境の `ensure` を一度呼び、待つ（keeper の `prepare`）。reject なら何も保存せず、その理由で拒否する。古いイメージの VM で PTC を選んだ場合はここで止まる（「7.」）。
  3. 保存し、keeper にそのボットをもう一度 ensure させ（`reconcile`）、プリセットを組み直す。
- `previewPreset` も `toolExecution` を受け取る（合成だけを確かめる。環境の ensure は呼ばない）。
- `BotView` に `toolExecution` を足す（Web UI は `bots.watch` で今の値を知る）。

### Remote（`bots`）

| メソッド                              | 返すもの           |
| ------------------------------------- | ------------------ |
| `setToolExecution(id, toolExecution)` | 保存後の `BotView` |

拒否: `bot-tool-execution/not-found`（ボットが無い）、`bot-tool-execution/refused`（合成できない、環境が用意できない。message に理由）、`gateway/bad-request`（値が違う）。

## 4. 合成（`host/preset/compose.ts`）

```
bot-environment（cordis:group、isolate は今のまま）
 ├─ 環境の行（rows(bot)。PTC なら ptcRuntime を出す行を含む）
 ├─ bot-core の行（今のまま）
 ├─ env-bot-core-present
 ├─ env-bot-core-tool-executor   @deepseek-ai/dsh-tool-executor-ptc   ← PTC のときだけ
 ├─ env-bot-core-compaction
 └─ テンプレート + overlay の行
```

- `CompositionInput` に `toolExecution`、`EnvironmentLayer` に `toolExecutions` を足す。
- `toolExecution` が `layer.toolExecutions` に無ければ合成の問題: `the bot's environment "<id>" cannot run tools through run_code programs (tool execution "ptc")`。
- PTC のとき、bot-core が自分で `env-bot-core-tool-executor` を入れる（present の行と同じく bot-core の行。config は無し、DSH の既定）。グループの中なのでプリセットの scope に登録され、Host のルートの native より近い。
- `env-bot-core-tool-executor` の id と `@deepseek-ai/dsh-tool-executor-ptc` は bot-core の行として扱う（環境の行には使わせない）。
- **テンプレートと overlay での拒否は残す。** `dsh-ptc-runtime-node`、`dsh-tool-executor-ptc`、`dsh-workflow-ptc` は今のとおり拒否する。さらに `@deepseek-ai/dsh-tool-executor-native` も拒否する（理由の文: 「bot-core sets how the bot's tools run (its tool execution setting)」）。同じ scope に executor を 2 つ置くと、後から読み込まれた方が失敗し、どちらが残るかが読み込みの順で決まるため。
- **native のボットのプリセットは今と同じ**（行も版も変わらない）。既存のボットの版は、この変更で変わらない。
- 合成の結果（`BotPresetComposition`）と登録（`PresetRegistration`）に `toolExecution` を足す。

## 5. 隔離（`host/preset/isolation.ts`）

- Agent に付ける pin（その Agent が始めた版）に `toolExecution` を足す。
- PTC の版で動く Agent では、`parent` の無い（モデルが直接した）呼び出しは `run_code` だけを通す。ほかは「`<tool>` can only be called from inside a run_code program: this bot runs its tools as programs.」で断る。
- PTC の executor が選ばれていれば、直接の呼び出しは executor が先に `UNKNOWN_TOOL` で断るので、この guard に届かない。届くのは executor の行が使えずルートの native が選ばれたときだけで、そのときボットのツールは動かない（native で動くことはない）。
- 入れ子の呼び出しは今と同じ規則（ボットのツールか、許された Host のツールか）で調べる。
- DSH は、モデルのステップごとにツールの定義を控え、呼び出しのときに同じオブジェクトかを照合する。ステップの途中で登録し直したツールは、中身が同じでも定義なし（`definition` が無い呼び出し）として guard に届く。同じ `run_code` のプログラムの中で再試行しても通らない。
- 定義の無い呼び出しは、許された Host のツールを除き、次の順で理由を分けて断る。
  1. ボット自身のツールとして今ある: `"<tool>" was updated after this step started, so this call did not run. You may still use it: …`。続けて、PTC では新しい `run_code` で、native では次のステップで呼ぶように伝える。Host に同じ名前のツールがあっても、こちらを返す。
  2. Host のツールとしてだけある: `"<tool>" is a Host tool this bot may not use.`
  3. どちらにも無い: `"<tool>" is not available to this bot now.`

## 6. 環境（`@loutres/dsh-bots/vm`）

### 行（`src/host/rows.ts`）

native は今と同じ。PTC では次のように変わる。

```yaml
- id: env-ssh
  name: "@loutres/dsh-bots/vm/ssh"
  config:
    launch:
      kind: node-script
      node: /usr/bin/node
      bootstrapPath: <ptcBootstrap> # PTC のときだけ
      bootstrapHash: <ptcBootstrapHash> # PTC のときだけ
    # ほかは今のまま
- { id: env-sandbox-policy, … } # 今のまま
- { id: env-fs, … }
- { id: env-subprocess, … }
- { id: env-shell, … }
- id: env-sandbox # PTC のときだけ
  name: "@loutres/dsh-bots/vm/sandbox"
- id: env-ptc-runtime # PTC のときだけ
  name: "@loutres/dsh-bots/vm/ptc-runtime"
  config:
    launch: { kind: node-script, executable: /usr/bin/node, bootstrapPath: <ptcBootstrap> }
    timeoutMs: <ptcTimeoutMs>
    maxTimeoutMs: <ptcMaxTimeoutMs>
- id: env-program-images # PTC のときだけ
  name: "@loutres/dsh-bots/vm/program-images"
  config: { directory: <programImages> }
```

- `bootstrapPath` / `bootstrapHash` を `env-ssh` に入れるのは PTC のボットだけ。helper は hello でそのファイルの sha256 を返し、接続は設定の値と比べる（違えば接続しない）。native のボットや、bootstrap の無い古いイメージの VM の接続は壊さない。
- `./sandbox`（`BotVmSandbox`、`SandboxProvider`）: `confine` はいつも `SandboxUnavailableError` で断る。ボットの VM が境界で、VM の中のプログラムは閉じ込めない（ポリシーはいつも `danger-full-access`、`./full-access-policy`）。runtime はこのモードで `confine` を呼ばないので、この行は inject を満たすためと、もし呼ばれたときに閉じ込めずに動かさない（fail closed）ためにある。素通しはしない（`dsh-sandbox` の決まり）。
- `./ptc-runtime`（`BotVmPtcRuntime`）: `@deepseek-ai/dsh-ptc-runtime-node` の `NodePtcRuntime` を継いで、`sandboxMode` を undefined にするだけのもの。`./fs` と同じ理由で、VM が要らない `sandbox_permissions` / `justification` を `run_code` に出させない（ボットのセッションの承認は `never` なので、出しても必ず断られる）。実行モードは DSH の scoped REPL で、行に `executionMode` は書かない。以前は `per-call`（プログラムは関数の本体、プロセスは 1 回ごと）を選んでいたが、DSH 0.4.0-alpha.2 で scoped REPL 以外のモードが無くなった（`per-call` と書いた行は読み込みに失敗し、VM の bootstrap も関数の本体を受け付けない）。0.3.0-rc.1 からの 0.3 系でも scoped REPL が既定なので、書かなければ対応するどの版でも同じ動きになる。トップレベルの `return` は使えず、トップレベルで宣言した名前は同じ Agent の後のプログラムに引き継がれる。Agent ごとの Node のプロセスは Agent が終わるまで VM に残り、その間は VM への SSH 接続も閉じない。時間の上限は「6. 設定」の `ptcTimeoutMs`（既定 600 秒）と `ptcMaxTimeoutMs`（最大 3600 秒）を行の `timeoutMs` / `maxTimeoutMs` に入れる。ほかの上限は DSH の既定。
- `launch.executable` は `guestNode`、`bootstrapPath` は `ptcBootstrap`。`dsh-ssh` の README は `ctx.ssh.ptcLaunch` を `NodePtcRuntime` の `launch` に渡すとしているが、行の config は合成のときに決まるので、同じ値（helper の executable と `bootstrapPath`）を合成のときに書く。接続が確かめた sha256 と同じファイルを指す。
- `./program-images`（`BotVmProgramImages`）: PTC のプログラムに渡す画像を VM に写す。くわしくは「プログラムの中の画像」。
- `toolExecutions` は `["native", "ptc"]`。`isolate` は今のまま（`sandbox` と `ptcRuntime` は bot-core がいつも isolate する）。

### 設定（bot-vm の config）

| 項目               | 既定                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `ptcBootstrap`     | `/opt/dsh-ptc-runtime/node_modules/@deepseek-ai/dsh-ptc-runtime-node/lib/process.js`                                |
| `ptcBootstrapHash` | `PTC_BOOTSTRAP_SHA256`（DSH 0.4.0-rc.2 の `lib/process.js` の sha256）                                              |
| `programImages`    | `/home/bot/.cache/dsh-bots/program-images`。`run_code` のプログラムに渡す画像を VM に写す場所（ワークスペースの外） |
| `ptcTimeoutMs`     | `PTC_TIMEOUT_MS`（600000）。`run_code` の既定の時間。プログラムの中のツール呼び出しと承認の待ちを含む               |
| `ptcMaxTimeoutMs`  | `PTC_MAX_TIMEOUT_MS`（3600000）。`run_code` の `timeoutMs` で頼める最大                                             |

`PTC_BOOTSTRAP_SHA256` は `HELPER_SHA256` と同じ扱いの定数（`src/index.ts`）。テストで、`infra/vm/build-base-image.sh` の既定値と、devDependency の `@deepseek-ai/dsh-ptc-runtime-node` の `lib/process.js` の sha256 と同じことを確かめる（DSH の版を上げたときに気づくため）。

### プログラムの中の画像（`./program-images`）

PTC のボットでは、`run_code` のプログラムは VM の中で動き、`tools.read_image(path)` などが返す画像をプログラムの中から読めるパスで受け取る。DSH の PTC のレジストリ（`dsh-tool-registry-ptc`）は、入れ子の呼び出しの結果の画像ブロックを `PtcImage` に変えるとき、`attachments.imageHostPath(ref)` が返す DSH の Host 上のパスを `fs.processPathFromHostPath(hostPath)` でプログラムのファイルシステムのパスに写す。Host の画像は VM の中にはなく、これまでの `BotVmFileSystem`（`dsh-fs-ssh`）はこの写しを行わなかった。そのため `read_image` と `cua` は `Image storage must expose a readable path in the program filesystem` で失敗し、ほかのツールの画像はプログラムに渡らずモデルの文脈に残っていた。

そこで、`tools/post-execute` で入れ子の呼び出しの結果の画像を VM にコピーし、その Host のパスだけを VM のコピーのパスに写す。

- 状態（`src/host/program-images.ts`）: I/O を持たない。画像の添付の id と media type から、`directory` の下の VM のパスを作る（id は `encodeURIComponent` で安全にし、拡張子は media type から決める）。コピーした Host のパスと VM のパス、その画像を使っている `run_code` の実行（トークン）を参照数として持つ。同じ画像を複数の実行が使うことがあり、使う実行が無くなったときだけ VM のファイルを消す。`lookup(hostPath)`、実行の `acquire`、実行の `release`（消す VM のパスの一覧を返す）、`forget` を持つ。
- `BotVmFileSystem`（`src/plugins/fs.ts`）: `processPathFromHostPath(hostPath)` をこの状態の `lookup` に写す。`sandboxMode` の上書きは今のまま。写せない Host のパスは `undefined`（`dsh-fs` の決まり）。
- プラグイン（`src/plugins/program-images.ts`、行 `env-program-images`、`@loutres/dsh-bots/vm/program-images`）は PTC のボットのときだけ行に入れる（`executionRows`）。`fs` と `attachments` を inject し、`fs` がこのボットの `BotVmFileSystem` でなければはっきり失敗する。`tools/post-execute`（`prepend`）で `next()` の決定をそのまま返し、入れ子の呼び出し（`exec.parent` がある）でエラーでなく accept された結果の画像について、`attachments.imageHostPath(ref)` と `attachments.readImage(ref, signal)` でバイトを読み、`fs.resolve` と `fs.writeBytes` で VM の `directory` に書く（親ディレクトリは `fs.writeBytes` が作る）。同じ Host のパスが既にコピーされていて使う実行がいるなら書かない。書いた後、実行 `exec.parent.token` で状態に数える。コピーに失敗したら例外を投げ、DSH の pipeline がその入れ子の呼び出しをエラーにする。
- 寿命: コピーは、その `run_code` の実行が終わったとき（成功、失敗、キャンセルのどれでも `tools/result` が来る）に `exec.token` で `release` する。ほかの実行がまだ使っていなければ、その VM のファイルを消す。プラグインが外れたら状態を忘れ、`fs` から外す（VM のファイルは残ってよい）。最初にコピーする前（最初に使うとき）に、`directory` を一度空にして、落ちたプロセスが残したファイルを消す。
- ベースディレクトリ: ボットの VM の設定 `programImages`（既定 `/home/bot/.cache/dsh-bots/program-images`）を行の config の `directory` に入れる。`.cache` は保存する home から外す（`src/host/guest-home.ts`）ので、ホームの保存と戻しでも残らない。ワークスペースの外に置き、ボットのファイルには混ぜない。

### ensure

PTC の target では、今の手順（SSH が答える、helper を温める、ripgrep をつなぐ）の後、egress を測る前に、VM の中の `ptcBootstrap` の sha256 を `sha256sum` で確かめる。無い、または違えば ensure は次の理由で reject する。

`the bot VM (<alias>) has no PTC bootstrap <path> with sha256 <hash>: it was created from a base image without it; switch the bot's tool execution back to native, or let its VM be created again from a current base image`

### ベースイメージ（`infra/vm/provision-base.sh`、`build-base-image.sh`）

- dsh-ssh の helper と同じやり方で入れる: `npm install --prefix /opt/dsh-ptc-runtime --legacy-peer-deps "@deepseek-ai/dsh-ptc-runtime-node@${DSH_VERSION}"`、`lib/process.js` の sha256 を `PTC_BOOTSTRAP_SHA256` と比べ、違えばビルドを失敗させる。持ち主は root、group と other は書けない。
- `lib/process.js` は `node:` の組み込みしか import しない単体のファイルなので、peer（DSH の Host 側のパッケージ）は入れない（`--legacy-peer-deps`）。
- `build-base-image.sh` は `PTC_BOOTSTRAP_SHA256` の既定値を持ち、`provision-base.sh` に渡す。

## 7. 既存のボットとイメージ

- 既存のボットは移行で `native` になる。プリセットの版は変わらない。
- **VM は作り直されない。** bot-vm は、今あるインスタンスをイメージが変わっても作り直さない（infra/vm/README.md「Existing VMs are not affected by a rebuild」）。bootstrap の無いイメージから作られた VM のボットは、PTC を選んでも VM にファイルが無い。
- そのときは次のようになる。
  - Web UI や `bot_settings` から PTC に変えると、「3.」の手順 2 の ensure が「6. ensure」の理由で reject し、設定は保存されない（今の方式のまま動き続ける）。拒否の理由が設定の行に出る。
  - PTC のまま VM が別の古いイメージから作り直されたとき（VM host を変えた、など）は、ensure が同じ理由で失敗し、ボットのプリセットは登録されない（ほかの ensure の失敗と同じく、理由を見せて retry する）。オーナーが native に戻すと、ensure がやり直されて戻る。
- 今公開しているイメージ（`IMAGE_TAG`）には bootstrap が無い。PTC を使えるのは、この変更を入れたイメージで作った VM だけ。リリースでは新しいイメージを作って公開する必要がある（このブランチではしない）。

## 8. 設定を変えたときの live セッション

- 方式が変わると、そのボットのプリセットの版が変わる（PTC の行が増える・減る）。
- 動いている Agent は始めた版のまま（前提の最後の項目）。だから **変更は、その後に作られたセッション（New session、スケジュールの単独実行、サブエージェント）と、作り直された Agent に効く。動いている Main は DSH を再起動するまで今の方式のまま。**
- 同じボットの中で、PTC のセッションと native のセッションが同時に動くことがある。どちらも自分の版の決まり（「5.」）で隔離される。

## 9. 設定の目録（`bot_settings`）

区画 `tools`（docs/specs/bot-settings.md の並びで `models` の次）。

| 項目        | 値                           | 変更    |
| ----------- | ---------------------------- | ------- |
| `execution` | `native` / `ptc`（`choice`） | approve |

- 名前: 「ツールの実行方式」（en "Tool execution"）。場所: 「ボットの設定 > ツール」。選択肢の名前: 「直接呼び出し（native）」「プログラム（PTC）」。
- agentNote（英語）: How you call your tools: native calls each tool directly; ptc lets you call only run_code, and your TypeScript program calls the other tools. A change applies to sessions started after it; this running session keeps its way until DSH restarts.
- `apply` は `configurePreset` を通る（「3.」。同じ検査、同じ保存）。

## 10. Web UI（`client/settings/`）

- ボットの設定に区画「ツール」（`bot-core.tools`、order 178、Models の次）を足す。
- 1 つのグループ（タイトルなし）に行「実行方式」。行の右端に `Segmented`「直接呼び出し」「プログラム（PTC）」。選んだときに `bots.setToolExecution` で保存する（docs/specs/ui-design.md の即時保存）。保存中は `Segmented` を無効にする。
- 拒否は行の meta（`danger`）に出す（「失敗しました: <message>」）。次に受け付けられた保存で消える。
- 今の値は `bots.watch` の `BotView.toolExecution`。

## 11. 実装で確定したこと

**保存とコントラクト**

- 保存はボットのレコードの `toolExecution`（`host/domain.ts`。optional なので版は上げず、スキーマのスナップショットだけ更新した）。別の storage domain にしなかったのは、テンプレートと overlay と同じく合成の入力で、`registry.setPreset` の書き込みキューの中で合成と一緒に検査できるため。
- 起動時の移行は `migrateToolExecutions(table)`（`host/registry.ts`）。ボットの表を開いた直後、realizer や keeper が読む前に呼ぶ。読み手は `toolExecutionOf`（値が無ければ例外）。realizer は値の無い source を「the bot has no tool execution setting (bot-core completes it at start-up)」という合成の問題にする。
- `configurePreset` / `previewPreset` は `host/preset/configure.ts` の `createPresetConfigurator` に移した。拒否は `PresetConfigurationError`（`reason`: `not-found` / `invalid` / `refused`）。Remote ではそれぞれ `bot-tool-execution/not-found`、`gateway/bad-request`、`bot-tool-execution/refused`（`host/preset/panel.ts`）。
- 手順 2 の ensure は `EnvironmentKeeper.prepare(bot)`。keeper の状態（ready、retry）には触らない。PTC に変えるときだけ呼ぶ。
- 方式が変わったときだけ、保存の後に keeper の `reconcile` を呼ぶ（native に戻したとき、PTC の ensure の失敗で止まっていたボットもここで戻る）。
- `BotEnvironmentInfo`（`bot.environment()`）には `toolExecutions` を足していない（使う人がいない）。

**合成と隔離**

- `env-bot-core-tool-executor` は revision の token の元（`revisionOf`）にも入る。native では何も足さないので、既存のボットの digest と token は前と同じ（`preset-compose.test.ts` の「byte-identical」のテストがそのまま通る）。
- 隔離の guard は `{ name, direct }` を受け取る（`direct` は `ToolExecution.parent` が無いこと）。前の bot-core が付けた pin には `toolExecution` が無い。その版のころは PTC が無かったので native として扱う。
- PTC の Agent の `parent` の無い呼び出しを断る文: `"<tool>" can only be called from inside a run_code program: this bot runs its tools as programs.`

**環境（bot-vm）**

- `./sandbox`（`src/plugins/sandbox.ts`）は `SandboxProvider` を継ぎ、`confine` は `SandboxUnavailableError(mode, "a bot's VM is its boundary: …")` を投げる。
- `./ptc-runtime`（`src/plugins/ptc-runtime.ts`）は `NodePtcRuntime` を継ぎ、`sandboxMode` だけを undefined にした。`@deepseek-ai/dsh-ptc-runtime-node` と `@deepseek-ai/dsh-sandbox` は peerDependencies（DSH に入っている。`dsh-sandbox-policy` と同じ扱い）。
- bootstrap の確かめ方は `sha256sum -- <ptcBootstrap>` の最初の欄と `ptcBootstrapHash` の比較。終了コードが 0 でない、または値が違えば ensure を失敗させる。
- `PTC_BOOTSTRAP_SHA256` は `51ccbd90a8105edd6bc853db46aff04e429f0f39ea28f530f4dbd8524ed2b161`（npm の `@deepseek-ai/dsh-ptc-runtime-node@0.4.0-rc.2` の `lib/process.js`。0.4.0-rc.1 のものと同じ。DSH の Host に入っているものとも同じ）。0.3 系の Host とも制御のプロトコルは同じで、0.3.0-rc.1〜rc.5 の `lib/process.js`（`0756d51f…`）とは別のファイルなので、それで作った VM の PTC のボットは VM を作り直すまで ensure に失敗する。`test/ptc-runtime.test.ts` が devDependency の `process.js` と `build-base-image.sh` の既定値を確かめる。
- `test/ptc-runtime.test.ts` は、bot-vm の `ssh`（`bootstrapPath` と `bootstrapHash` つき）、dsh-ssh の本物の helper、`dsh-subprocess-ssh`、`./sandbox`、`./ptc-runtime` を組んでプログラムを動かす（「前提」の spike をテストにしたもの）。
- `./program-images`（`src/plugins/program-images.ts`）は PTC のボットの行 `env-program-images` だけに置く。状態は `src/host/program-images.ts` の I/O のない `createProgramImageCopies` に分け、`BotVmFileSystem` は `setProgramImages` で受け取った状態の `lookup` だけを `processPathFromHostPath` に使う。
- 画像の VM のパスは添付の id（`encodeURIComponent`）と media type の拡張子から作る。コピーするのは入れ子の呼び出しの `tools/post-execute` で、`next()` の決定（別の listener が accept で置き換えた content を含む）を見る。`block` やエラーではコピーしない。同じ Host のパスの同時のコピーは一つにまとめ、既に使う実行がいれば書き直さない。
- 参照数は `run_code` の実行のトークン（入れ子の呼び出しの `exec.parent.token`、`run_code` 自身の `tools/result` の `exec.token`）で数える。消すのは使う実行が無くなったときだけで、消す処理は `tools/result` から始まり、終わりの signal では止めない（`FS_NOT_FOUND` だけは既に消えているものとして無視する）。
- 最初のコピーの前に `directory` を一度片付ける。`directory` にファイル以外があるときは失敗する。画像をコピーできないときは `attachments.readImage` や `fs.writeBytes` の失敗を `could not copy image "<id>" into the bot VM: <理由>` で包んで投げ、pipeline が入れ子の呼び出しのエラーにする。`attachments.imageHostPath` が `undefined` のときは `image storage exposes no host path for "<id>"` で失敗する。
- フックは `ctx.on` でプラグイン（ボットのプリセットのグループの scope）に登録する。DSH は `tools/post-execute` と `tools/result` を `exec.agent` で scope を絞って届ける（`dsh-tools` の `pipeline.ts`）。`tools/post-execute` は PTC の入れ子の呼び出しの `commit` で `executor.complete` が返る前に終わるので、その後の `PtcImage` への変換が写しを見られる。`tools/result` は `finish` から届き、キャンセルや失敗でも `complete` を通るので `run_code` の終わりを取りこぼさない。
- ベースディレクトリは bot-vm の設定 `programImages`（既定 `DEFAULT_PROGRAM_IMAGES_DIR` = `/home/bot/.cache/dsh-bots/program-images`）。`settingsOf` から `RowSettings` を通り、行の config の `directory` に入る。プラグインの Config の `directory` の既定も同じ値。
- 順序のテスト（`test/vm/ptc-image-order.test.ts`）は DSH の本物の `ToolsService` と `PtcToolRegistry` を組んで、入れ子の呼び出しの `tools/post-execute` が終わってから PTC が画像を写すことを確かめる。`@deepseek-ai/dsh-tools` と `@deepseek-ai/dsh-tool-registry-ptc` はそのテストのために root の devDependencies に 0.4.0-rc.2 で入れた（`package.json` の `"//"` に理由を書いた）。DSH の版を上げるときにこの順序が変わればテストが落ちる。

**画面**

- 区画「ツール」は order 178、アイコンは新しい `IconCode`（`< / >`。dsh-bots の設定のレンチと分けた）。文言: 「ツール」「ツールの実行方式」「直接呼び出し」「プログラム（PTC）」（en: Tools、Tool execution、Direct calls、Programs (PTC)）。
- 保存中は `Segmented` を無効にする。拒否は「失敗しました: <message>」を行の meta（`danger`）に出す。

**動作確認（agent-lab の VM `lab-ptc-7b3e`、DSH 0.2.2-rc.5、モデルは opencode-go の deepseek-v4.1-flash）**

- この変更の `provision-base.sh` でベースイメージをその VM の Incus でビルドした。ビルドのログで `process.js sha256 c01308c5…` が定数と一致した。bot-vm は `manageImage: false` で使った。
- ボット Pia を作り（native）、Web UI の「ツール」で「プログラム（PTC）」に変えた。保存され、プリセットが組み直された。
- Pia の新しいセッションでは、モデルが直接呼べるツールは `run_code` だけだった（モデルの答えと、会話のログが「Code」の中の「Bash」になっていることで確かめた）。プログラムの中の `os.hostname()` は VM の名前 `dsh-bot-d728bb5c`、`process.cwd()` は `/home/bot/workspace` だった。同じプログラムの中の `tools.read` も動いた。
- 変更の前からいた Pia の Main は native のままで、DSH を再起動した後は `run_code` だけになった（「8.」のとおり）。
- ボット Nate（native）の新しいセッションでは、今までどおり各ツールを直接呼べた（hostname は `dsh-bot-1165d118`）。
- Nate の VM から bootstrap を一時的に動かして PTC に変えようとすると、「6. ensure」の理由で拒否され、設定は native のままだった（行の meta に理由が出た）。ファイルを戻した後、native の Nate に `bot_settings` で PTC に変えるよう頼むと承認のカード（「Tool execution: Direct calls (native) → Programs (PTC)」）が出て、「変更する」で保存された。「ボットが変えた設定」にも記録された。その後 Web UI で native に戻した。

- PTC の Pia から `bot_settings` で native に戻すよう頼み、承認を 2 分以上待たせた。`run_code` は既定の 120 秒で時間切れになり、承認は取り下げられ（「the approval was withdrawn before an answer; nothing changed」）、設定は変わらなかった。モデルはそれを読んで `timeoutMs` を長くした `run_code` でやり直し、2 回目の承認で native に変わった。確認の後、Web UI で Pia を PTC に戻した。

**待ち時間の上限（後から決めたこと）**

- PTC では、プログラムの中のツールが待つ時間（承認、`ask_user_question`、コネクターの承認待ちなど）が `run_code` の時間の上限に入る。上限を過ぎると呼び出しは取り下げられ、何も変わらない（fail closed）。native にはこの上限が無い。DSH の既定（120 秒、最大 600 秒）では、上の動作確認のとおり、2 分を超える承認が時間切れになった。
- ユーザーの決定で、ボットの VM の PTC runtime（`env-ptc-runtime` の行）だけを **既定 600 秒、最大 3600 秒** にした。Host の DSH の ptc-runtime は変えない。
- 値は bot-vm の設定 `ptcTimeoutMs` / `ptcMaxTimeoutMs`（既定は定数 `PTC_TIMEOUT_MS` / `PTC_MAX_TIMEOUT_MS`、`src/index.ts`）に持たせた。`requestTimeoutMs` と同じく bot-vm の Config から `RowSettings` を通って行の config に入る。
- `run_code` の schema の `timeoutMs` の説明には、runtime の `timeout`（`{ defaultMs, maxMs }`）から「Default 600000; capped at 3600000」が出る。PTC の executor の 1 回の呼び出し数の上限（`maxSubCallsPerMinute` × 分）も時間に比例して増える（600 秒で 10240 回）。
- 変えると `env-ptc-runtime` の行が変わるので、PTC のボットのプリセットの版が一度変わる。native のボットは変わらない。

**決めきれなかったこと**

- 保存の前の拒否でも、ensure の理由の文は「switch the bot's tool execution back to native」を含む（ensure には、保存の前の確認か、保存した後の ensure かが分からない）。拒否のときはボットは native のままなので、少し合わない。
- 古いイメージの VM で PTC を使うには VM を作り直すしかないが、bot-vm にも Web UI にも VM を作り直す操作は無い。ensure の中で Host の DSH の `lib/process.js`（同じ版）を VM に入れる案もあるが、「ベースイメージに入れる」の決定に合わせて入れていない。
- 今公開しているイメージには bootstrap が無いので、リリースでは新しいイメージを作って公開する必要がある。
