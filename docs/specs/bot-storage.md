# bot-core の保存の寿命（ストレージドメインを閉じる順序）

状態: 実装済み（末尾「実装で確定したこと」）

## 目的

bot-core はストレージドメインを 21 個（Host に 20 個、`credentials` の子に `dsh_bot_channels` が 1 個）開く（Host の 20 個目は docs/specs/bot-feedback.md の `dsh_bot_feedback`）。以前は各ドメインの disposer が `void domain.close()` で close の promise を捨てていたので、Cordis は close を待たずに次の `apply` を始めた。DSH の storage-domain は、閉じ終わるまで名前を空けない（閉じている途中の `open` は `already-open`）。このため、書き込みの途中で bot-core を読み直すと `apply` が `already-open` で失敗し、bot-core 全体（`credentials` の子なら全チャネル）が止まることがあった。

また、各ストアは自分の直列の書き込み列（`serial`）を持っていたが、閉じるときにそれを待つものが無かった。閉じ始めた後の書き込みは `closed` で断られ、複数の記録を書く変更（ボットのグループの変更など）が途中までしか保存されないことがあった。

## 1. 保存の寿命（StorageLifetime）

`host/storage/lifetime.ts`（Context を受け取らない純粋なモジュール）が、1 つのファイバーの保存をまとめて持つ。

```ts
interface StorageLifetime {
  open<D extends ClosableDomain>(open: () => Promise<D>): Promise<D>
  queue(): WriteQueue // ストアの書き込みの列。閉じるときに空になるまで待つ
  lock(): OperationLock // 複数のストアやサービスにまたがる操作を 1 つずつ通す。閉じるときに待たない
  close(): Promise<void>
}
```

- `open` は開いたドメインを覚える。閉じ始めた後の `open`・`queue`・`lock` は `StorageClosedError` で断る。閉じ始めたときに開いている途中だったドメインも閉じ、その `open` は `StorageClosedError` で断る。
- `close` の順序は決まっている。
  1. すべての列と錠が新しい仕事を断る（`StorageClosedError`）。
  2. すべての列が空になるまで待つ。列に入っていた仕事は、複数の書き込みも最後まで終わる。
  3. すべてのドメインの `close()` を同時に呼び、すべてを待つ。
  4. 1 つでも失敗したら、残りも閉じた上で `AggregateError` で失敗する（Cordis がログに出す。プロセスは落ちない）。
- `close` は何度呼んでも同じ promise を返す。

bot-core の `apply` は最初の effect として `ctx.effect(() => () => storage.close(), "bot-core: storage")` を登録し、20 個のドメインを `storage.open(() => services.storageDomain.open(SPEC))` で開く。Cordis は disposer を登録の逆順に始めるので、保存は最後に閉じ始め、Cordis は close の promise を待ってから次の `apply` を始める。ただし、逆順なのは始める順だけで、disposer は同時に走る（`Promise.all`）。ほかの disposer の非同期の後半（`realizer.dispose`、`attachments.dispose`、`hub.dispose`、`vaultSessions.dispose`）は保存が閉じている間も走り、そこからの書き込みは `StorageClosedError` で断られる。`credentials` の子は自分の寿命（`channelStorage`）を持ち、その子の最初の effect で閉じる。`dshHomePath` の子（Spaces）と `credentials` の子（Web 検索の秘密）が使う列と錠は、子の中ではなく `apply` で 1 回だけ作る。子が読み直すたびに列が増えたり、閉じ始めた後に子の中で `queue()` が投げたりしないため。

プラグインの更新（DSH の HMR）は、古いプラグインを `registry.delete` で外し、その fiber のアンロード（disposer の promise を含む）を `fiber.await()` で待ってから新しいプラグインを登録する（`dsh-hmr` の `reload`）。設定の変更は `fiber.update` による読み直しで、これもアンロードの後にロードする。どちらの場合も、新しい `apply` が `open` を呼ぶのは古い寿命が閉じ終わった後なので、`already-open` にならない。

Discord と Matrix は bot-core の型しか import できない（設計ルール 8）。どちらもドメインは 1 つで、disposer は `() => domain.close()` で promise を返す。

## 2. 書き込みの列と操作の錠

- **書き込みの列**（`WriteQueue`）: ストアは `deps.queue.run(job)` で書く。job は同期的に決め、自分のテーブルに書く（`put`・`delete`・`deleteMany`・`update`・global の `set`、Spaces の blob ストアは自分の blob ファイルの `write`）ことだけをする。別の列、サービス、タイマー、ネットワークを待たない。待つと、閉じるときの「列が空になるまで待つ」が終わらなくなるため（設計ルール 100）。
- **操作の錠**（`OperationLock`）: 複数のストアやサービスにまたがる操作は、錠で 1 つずつ通し、保存の部分だけを列の job にする。錠の操作はサービスを待ってよい。閉じ始めた後の新しい操作は `StorageClosedError` で断る。動いている操作は待たない。その操作の後の保存は `StorageClosedError` で断られる。
  - 錠を使う操作: ボットの記録のすべての書き込み（`host/registry.ts`。作成・名前の変更（Main の改名）・Main の修復・旧 Workspace の移行は錠の中でサービスを待ち、削除・Main の差し替え・プリセットの変更・作成の失敗の記録などは `lock.run(() => queue.run(job))`。セッションの記録（`adopt`・`forget`）だけは列で書く。Main を始める処理が錠の中から `adopt` を待つため）、送信者ポリシーの判断（`host/senders/policies.ts`）、Spaces の公開・削除・忘却・掃除（`host/spaces/manage.ts`）、設定の取り消し（`host/settings/panel.ts`）、ようこそガイドのボット作成と終了（`host/onboarding/panel.ts`）、チャネルの設定と共有設定の変更・削除・失敗の記録・更新（credentials を読み書きする。`host/channels/settings.ts`・`shared-settings.ts`）、Web 検索の秘密の変更（`host/web/vault.ts`）。
- **割り切り**: 錠の操作は閉じるときに待たないので、複数のストアにまたがる操作（例: ボットの作成で、ボットの記録・モデル・VM スペック・コネクターを順に書く）は、アンロードの途中で止まることがある。1 つのストアの中の複数の書き込み（ボットのグループの変更、パスワードマネージャーのアカウントの削除、スケジュールの実行の記録など）は 1 つの job なので、最後まで書いてから閉じる。
- `host/save-queue.ts` は無くした。コネクターの設定と VM スペックは、今までどおり 1 つの列（`botSettingsQueue = storage.queue()`）を共有する。
- ストレージではない直列（ボットのプリセットの登録、Main のモデルの反映、メモ、スキル、設定のツール、Main の活動の記録、チャネルへの出力）は、`host/serial.ts` のキーごとの直列（`createKeyedSerial`）で 1 つずつ通す。保存の寿命では止めない（止めると、アンロードの途中の `void realizer.refresh()` などが断られる）。

## 3. 閉じた後の書き込み

- bot-core の列と錠が断るときの型は `StorageClosedError`（`storageClosed(error)` で判定する）。「アンロード中」という予期した結果なので、警告を出さない。次の呼び出し元で警告を出さないようにした: コネクターのイベントの通知（`host/events/delivery.ts`）、Spaces の操作の通知（`host/spaces/events.ts`）、コネクターの操作の保存と通知、イベントのポーリング、notice の配達済み、ボットのグループの通知・期限切れ・取り下げ、スケジュール、Main の活動の記録、heartbeat、スキルの整理、チャネルの初期設定の失敗の記録、削除したボットのデータの忘却、送信者の問い合わせの期限切れなど。
- Matrix は bot-core の列を使わず、自分のドメインに直接書く。閉じた後の書き込みは DSH の `DomainError`（`code: "closed"`）で断られる。同期ループは、カーソルの保存がこのエラーで断られたら、警告も「接続できない」の報告もせずに止まる（`domainClosed`、`packages/dsh-bots/src/matrix/host/records/domain.ts`）。
- Discord も自分のドメインに直接書く。カード・一覧・プロフィール・問い合わせの記録の書き込みがこのエラーで断られたときは警告を出さない（`domainClosed`、`packages/dsh-bots/src/discord/host/domain.ts`）。
- 複数の片付けをまとめて待つところ（削除したボットのデータの忘却、イベントの刈り込み）は `Promise.allSettled` で待ち、`StorageClosedError` ではない失敗をそれぞれ警告する（`unexpectedFailures`）。セッションの記録の忘却（`registry.forget`）は、失敗がすべて `StorageClosedError` なら `StorageClosedError` で失敗する。

## 実装で確定したこと

- password manager のセッションの disposer（`vaultSessions.dispose()`）も promise を返し、Cordis が待つ。
- 設計ルール 97（`storageDomain.open` は寿命の `open` の中だけ）、98（effect の disposer で promise を捨てない。`void`、浮いた promise（Biome の `noFloatingPromises`）、名前で渡した disposer。全パッケージ）、99（直列のチェーンは `host/storage/lifetime.ts` だけで、ストレージではない直列は `host/serial.ts` を使う）、100（列の job は書き込みだけを待つ。TypeScript の型で確かめる）を足した。
- テストは DSH の本物の storage-domain（`@deepseek-ai/dsh-storage-domain`、ルートの devDependency）とメモリの KvUnit でも動かす（`packages/dsh-bot-core/test/support/storage-facility.ts`）。`apply.test.ts` の偽の storage-domain も DSH と同じ決まり（閉じ終わるまで `already-open`、閉じ始めた後の書き込みは `closed`）に従う。
- bot-core の設定を変えたときに bot-core を読み直すかどうかは、この変更では扱わない。
