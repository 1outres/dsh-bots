# 管理中のセッションの fast mode 仕様

状態: `feat/session-fast-mode` で実装。

## 1. 目的

- ボットの Main が、管理中のセッション（docs/specs/bot-managed-sessions.md）の fast mode を扱えるようにする。`session_start` で始めるときに選び、`session_fast_mode` で後から切り替える。
- fast mode は、モデルの応答を速くするプロバイダの設定で、追加の料金がかかることがある。そのため、オンにできるのはオーナーが許可したボットだけにする。
- bot-core は特定のプロバイダを知らない。プロバイダのプラグインが登録する。

## 2. 契約

### 2.1 プロバイダの登録（`src/fast-mode-contract.ts`、パッケージの入口から再 export）

```ts
interface BotFastModeBackend {
  /** DSH の LLM プロバイダの id（例: claude-subscription）。 */
  readonly provider: string
  /** このモデルに fast mode があるか。調べられなければ reject する。 */
  supports(model: string): Promise<boolean>
  enabled(sessionId: string): boolean
  setEnabled(sessionId: string, enabled: boolean): Promise<void>
}

// Bot（ctx.bot）
registerFastModeBackend(backend: BotFastModeBackend): () => void
```

- `provider` ごとに 1 つ。空の id、関数の欠け、二重の登録は Error。返り値は登録の取り消し（何度呼んでもよい）。
- セッションごとのオン・オフを保存するのはプロバイダ側。bot-core は写しを持たない。Web UI のモデル選択から変えても、ずれない。

### 2.2 オーナーの許可

- `BotModelsView` に `fastModeAllowed: boolean` を足す。新しいボットも今あるボットも初めは `false`。
- 保存は `dsh_bot_models` の `models` の記録（`fastModeAllowed?: boolean`、省略できる項目なので version 1 のまま）。書くのは `host/models/store.ts` だけ（設計ルール 51）。起動時の `migrate` が項目の無い記録に `false` を書く。それ以外の読み手は、項目が無ければ Error にする。
- `bots` Remote に `setFastModeAllowed(id, allowed): Promise<BotModelsView>` を足す。`allowed` は boolean だけ受け付ける（ほかは `gateway/bad-request`、無いボットは `bot-models/not-found`）。モデルの役割ではないので `configureModels` には入れない。変更は `watchModels` に流れる。
- Web UI: 設定の「モデル」節の最後に行「fast mode の使用を許可」（`Allow fast mode`）のスイッチ。すぐ保存し、断られたら行の `danger` meta に出す。モデルの一覧が読めなくても切り替えられる。
- `bot_settings` の `models` に、読むだけの項目 `fast-mode` を足す（`change` は読み取り専用）。ボットは、承認のカードを通しても変えられない。
- 許可を外しても、すでにオンのセッションは変えない。以後、ボットが新しくオンにできなくなるだけ。

## 3. 判定（`host/managed/fast-mode.ts`）

オンにするときは次の順に確かめ、だめなら理由を返して何も変えない。

1. オーナーの許可がある。
2. セッションのモデルが分かる。
3. そのモデルのプロバイダが登録されている。
4. `supports(model)` が `true`。reject したら「確かめられなかった」として理由をつけて断る（使えるとも使えないともみなさない）。

モデル:

- 始める前: `session_start` が使うモデル（bot の main 役割、delegate、Workspace の許可のモデル）。`profile-default` は、そのときの DSH の既定。
- 今あるセッション: `modelSelection.next`（無ければ、まだ何も選ばれていないので DSH の既定）。

オフにするとき:

- 許可もモデルの対応も確かめない。登録されているプロバイダのうち、そのセッションがオンのものをすべてオフにする。オンのものが無ければ、もうオフだと答える。
- モデルを別のプロバイダに変えたあとでも、前のプロバイダに残ったオンを消せる。

## 4. ツール

| ツール              | 引数                    | 動き                                                               |
| ------------------- | ----------------------- | ------------------------------------------------------------------ |
| `session_start`     | `fast_mode?: boolean`   | 省略と `false` はオフのまま。`true` は最初のターンの前にオンにする |
| `session_fast_mode` | `session_id`, `enabled` | 管理中のセッションを切り替える。次のモデルの呼び出しから効く       |

- **`session_start`**: §3 の判定は、承認のカードを出す前、セッションを作る前に済ませる。順番は、作る → 管理を始める → オンにする → instruction を送る。オンにする所で失敗したら、instruction は送らず、「セッションは作られ、管理しているが、fast mode をオンにできず、指示は送っていない」とセッション ID つきのエラーにする。
- **`session_fast_mode`**: ほかの操作と同じく `call.session(id, 操作, 確かめ)` を通る。Workspace のセッションの承認（docs/specs/bot-managed-operator.md §7）もそのまま効く。すでに同じ状態なら、変えずにそう答える。アーカイブ済みのセッションでも使える（オフにできるように）。ターンは起こさない。サブエージェントは指定できない。
- **承認のカード**: `SessionAction` に `{ kind: "fast-mode", enabled }` を足す。`start` には `fastMode: true` を（オンのときだけ）足し、カードの詳細に 1 行出す。
- **`session_fork`**: 元のセッションがオンなら、写したセッションもオンにする。許可が無いとき、モデルが対応しないとき、確かめられなかったときは、オフのまま写し、結果の文にその理由を書く。写しと管理は成功なので、エラーにはしない。
- **`session_read`**: 頭の部分に `Fast mode: on.` か `Fast mode: off.` を出す（`data.head.fastMode`）。今のモデルのプロバイダが登録されていなければ出さない。サブエージェントを読むときも出さない。
- **`session_list`**: 1 行で伝える。許可が無ければ「オーナーが許可していない」。許可があれば、main・delegates・（見えているとき）Workspace のモデルのうち、対応するものの ID。確かめられなかったプロバイダは理由をつけて出す。`data.fastMode` にも同じことを入れる。

## 5. しないこと

- Main 自身の fast mode を切り替えること。Main は管理中のセッションではない。
- サブエージェントへの適用。オン・オフはセッション ID ごとなので、子は引き継がない。
- 料金の計算と上限。

## 6. claude-subscription（my-dsh-plugins）

- `ctx.inject(["bot"], …)` の中で `registerFastModeBackend` を呼び、返り値を `effect` で片づける。`bot` は必須の inject にしない（dsh-bots が無い DSH でもプロバイダは動く）。
- 渡すのは今の保存（`fast_mode` テーブル）と `adapter.supportsFastMode`。保存先とモデル選択の Remote は変えない。
- `registerFastModeBackend` の無い古い bot-core では登録せず、警告を 1 度出す。
