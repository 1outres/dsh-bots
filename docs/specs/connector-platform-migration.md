# dsh-bots をコネクター基盤に載せ替える 設計

状態: 設計を確定した（2026-12-28）。実装はまだしていない。

この文書で「今」と書いたものは、dsh-bots の `feat/connector-platform`（`8b48c42`）の実装を指す。基盤は `1outres/dsh-connectors` の `main`（`acbf6bd`）を見た。`hub.imports`（`6121434`）とメールの `importPolicy`（`fdfe6bd`）は、どちらも `main` にマージ済みのものを読んだ。基盤の設計は `dsh-connectors/docs/specs/connector-platform.md`（以下「基盤の設計」）。

## 目的

bot-core が持っているコネクター、アカウント、MCP、Workspace のコネクター、送信元ポリシー、イベントの poll を消し、`@loutres/dsh-connectors`（基盤）と `@loutres/dsh-connectors-default`（既定のコネクター）に任せる。bot-core には、ボットにしか意味の無いものだけを残す。

## 決まっていること

依頼の時点で決まっていたこと。この文書はこれに従う。

- dsh-bots は基盤と既定のコネクターを `dependencies` に入れ、`cordis.patch.yml` で両方の行を同じ id で `insert` する（今の bot-core の行と同じやり方）。1 回のインストールで全部が入り、先に基盤を入れていた人にも行は 1 つずつしかできない。
- ボットは使い手の種類 `bot` になる。bot-core が公開の `registerTargetKind` で登録する。
  - `ownsScope: true`
  - `surface: self`（bot-core がツールをボットごとの範囲に登録する）
  - `approval: deferred`。broker は bot-core の台帳。Web のトレイ、Main への notice、Discord と Matrix のカードは dsh-bots に残す。
  - セッションの区別は `main` / `working` / `bot`。
  - 能力は `files.read`、`files.write`、`process`（`location: "isolated"`、VM）と、module augmentation で足すボット専用の `bot.environment`、`bot.vault`、`bot.identity`。
  - `generation` は VM の環境から作る。`admit` はボット専用の規則（デスクトップの VM スペックの下限）。`escalate` は仲間のボットの発言を受けたターン。
- `desktop` と `browser` は dsh-bots に残し、公開の `registerConnector` で登録する。使い手の種類 `bot` とボットの能力を要る。
- 移った行（`connector-google`、`-outline`、`-redmine`、`-proton`、`-mcp`、`mail`）は dsh-bots から消す。
- bot-core のコネクター、アカウント、MCP、Workspace のコネクター、送信元ポリシー、イベントの poll のコードは消す。bot-core に残すのは次だけ。
  - 使い手の種類、ツールの登録（surface）、台帳と broker
  - Main へのイベントの届け方、`<id>_events_list` / `_events_ack`、`connector_pending_list` / `_cancel`
  - デスクトップとブラウザの作成時のオプション
  - 基盤の使い手のページを `{ kind: "bot", id }` で描くボットの設定の欄
- チャンネルの面（Discord、Matrix、Web）は、送信元の問い合わせの代わりに基盤の汎用の問い合わせ（`hub.inquiries`）を出す。
- 古いデータは、起動したときに bot-core の中で 1 回だけ移す（基盤の設計 10 章）。古い表と credential の記録を読み、`hub.imports` とメールの `importPolicy` を呼ぶ。アカウントの id は変えない。古い保存は、後の版まで読むだけにして残す。
- fallback は書かない。移行が済んだあとに残す互換のための部品も書かない。

## 決めたこと（2026-12-28）

10.2 の Q1〜Q10 は、すべて勧めた答えに決めた。

- Q1: 承認待ちは移す（G2 を基盤に足す）。
- Q2: 古い保存は 0.9.0 で消す。
- Q3: MCP の動的登録のクライアントは取り込み、基盤のアカウントのページから登録し直せるようにする。OAuth の callback の古い path は残さず、画面で新しい URI を案内する。
- Q4: イベントのカーソルは写さない。移行のときから読み直す。
- Q5: プロファイルの古い行の `disabled` だけを、1 回だけ新しい行に写す。`config` は写さない。
- Q6: デスクトップは VM スペックの下限（目安 4GiB、2 CPU。値は B6 で今の VM の既定値と比べて決める）を宣言する。
- Q7: Proton の削除待ちは写さず、件数を「移行」欄に出す。
- Q8: ボットの設定の「コネクター」欄のバッジは外す。
- Q9: 基盤の保存に残る snapshot はこの版では受け入れる。ログインを使うツールが snapshot を持たないことをテストで確かめる。
- Q10: bot-core にも基盤の依存と行を足す。

基盤の側は、G1、G3〜G13 を `dsh-connectors` の `main`（`f40680f`）に入れた。G2 と DSH 0.4.0-rc.1 への対応は作業中。

## DSH 0.4.0-rc.1 への対応（2026-12-28 に追記）

dsh-bots の `main` は DSH 0.4.0-rc.1 に対応した（`4601c49`）。載せ替えへの影響は次のとおり。

- Workspace はパスを持たなくなった（`workspaceRegistry.environments.mainDirectory()`）。dsh-bots の `host/managed/dsh-workspaces.ts` は Workspace のコネクターと付与と feedback のために両方の形を読む。Workspace のコネクターは基盤に移るので、基盤も同じ対応をする（作業中）。載せ替えのあとは、bot-core の付与と feedback だけがこの部品を使う。
- 基盤の `engines.dsh` と DSH のパッケージの版を dsh-bots と同じ範囲（`>=0.3.0-rc.1 <0.5.0-0`、0.4.0-rc.1 に固定）にそろえる。B0 では、両方の範囲が同じであることをテストで確かめる。

## 1. 棚卸し

コネクター、アカウント（connection）、MCP、Workspace のコネクター、送信元ポリシー、イベントに触るものを全部挙げる。印は次の 4 つ。

- **消す**: 代わりは要らない、または基盤がすでに同じことをする。
- **置き換え（X）**: 基盤か既定のコネクターの X が代わりになる。ファイルは消す。
- **残して変える**: ファイル（または中身の一部）を残し、基盤の口を使うように直す。
- **残す**: 変えない。

パスは `packages/dsh-bot-core/` を `core/`、`packages/dsh-bots/` を `bots/` と略す。

### 1.1 bot-core の Host（`core/src/host/`）

`connections/`（アカウント）は全部消す。基盤の `src/host/accounts/` が同じものを持つ。

| ファイル                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 印                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `access.ts`、`accounts.ts`、`callback-page.ts`、`clients.ts`、`complete-signin.ts`、`credential-http.ts`、`credential-records.ts`、`credential-server.ts`、`credential-signin.ts`、`credential-text.ts`、`forget.ts`、`identity.ts`、`managed-signin.ts`、`managed-status.ts`、`oauth-signin.ts`、`oauth.ts`、`open.ts`、`provider-answers.ts`、`providers.ts`、`removals.ts`、`secret-signin.ts`、`services.ts`、`sign-in-attempts.ts`、`sign-in-request.ts`、`store.ts`、`texts.ts`、`tokens.ts`、`vault.ts` | 置き換え（基盤の `hub.accounts`、`registerProvider`）                                   |
| `panel.ts`（アカウントの Remote の中身）                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 置き換え（基盤の Remote `connectorHubAccounts`）                                        |
| `domain.ts`（`dsh_bot_connections`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 移行のためだけに読む。`host/migration/legacy/` に写して読むだけにし、元のファイルは消す |

`connectors/`（コネクターの実行と台帳）は分けて扱う。

| ファイル                                                                                  | 印                                                                                                                                                   |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog.ts`（登録の検査）                                                                | 置き換え（基盤の `registerConnector`、`src/shared/definition.ts`）                                                                                   |
| `settings.ts`（有効化、設定値、イベントの届け方）                                         | 置き換え（基盤の `hub.entries` の上書き）。イベントの届け方だけは bot-core の新しい表に移す（3 章）                                                  |
| `permissions.ts`                                                                          | 置き換え（基盤の上書きの `permissions`、5.6 の規則）                                                                                                 |
| `readiness.ts`、`requirements.ts`                                                         | 置き換え（基盤の `hub.readiness`、`requires.connectors`）。`operatedRequirement` だけはデスクトップとブラウザの行に移す（2.5）                       |
| `runs.ts`、`execution.ts`、`arguments.ts`、`preview.ts`、`exclusive.ts`、`attachments.ts` | 置き換え（基盤の `src/host/run.ts`、`pipeline.ts`、`exclusive.ts`、`attachments.ts`）                                                                |
| `streams.ts`、`statuses.ts`                                                               | 置き換え（基盤に足す `hub.panels`。2.6 の G5）                                                                                                       |
| `backend.ts`、`panel.ts`（コネクターの Remote の中身）                                    | 置き換え（基盤の Remote `connectorHubEntries` と使い手のページ）                                                                                     |
| `needs.ts`                                                                                | 残して変える。`host/target/admission.ts` に移し、コネクターの id ごとの下限の表から作る                                                              |
| `environment.ts`（VM の readFile / writeFile / exec / spawn）                             | 残して変える。`host/target/capabilities.ts` に移し、`files.read`、`files.write`、`process`、`bot.environment` を開く                                 |
| `images.ts`                                                                               | 残して変える。`host/target/images.ts` に移し、`SurfaceCall.caller.admitImage` を作る                                                                 |
| `creation.ts`                                                                             | 残して変える。`host/target/creation.ts`。作成時に `hub.entries.add` でボットの置き場所に `desktop` と `browser` を足す                               |
| `tools.ts`（ツールの一覧と振り分け）                                                      | 残して変える。`host/target/surface.ts`。`TargetSurfaceView.tools(sessionClass)` に bot-core のツール（`<id>_events_*`、`connector_pending_*`）を足す |
| `broker.ts`                                                                               | 残して変える。`host/approvals/broker.ts`。`ApprovalBroker.submit` と `runApproved` の呼び出しに書き直す（4 章）                                      |
| `ledger.ts`、`action.ts`、`deadlines.ts`、`approvals.ts`、`texts.ts`                      | 残して変える。`host/approvals/` に移す。台帳の記録に `entryId` と `token` を足す                                                                     |
| `domain.ts`（`dsh_bot_connectors`）                                                       | 移行のためだけに読む（`host/migration/legacy/`）。台帳は新しい domain `dsh_bot_approvals` に移す                                                     |

`events/`（イベント）。

| ファイル                                  | 印                                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `poller.ts`                               | 置き換え（基盤の `hub.events` の poll）                                                                   |
| `visibility.ts`                           | 消す（送信元ポリシーの絞り込みは既定のコネクターのメールの部品が poll の中で済ませる）                    |
| `store.ts`                                | 残して変える。`host/inbox/store.ts`。ボットごとの受け箱（new / notified / acked）にし、カーソルを持たない |
| `delivery.ts`、`tools.ts`、`texts.ts`     | 残して変える。`host/inbox/` に移す                                                                        |
| `domain.ts`（`dsh_bot_connector_events`） | 移行のためだけに読む。新しい domain は `dsh_bot_events`                                                   |

`senders/`（送信元ポリシー）。

| ファイル                              | 印                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------- |
| `policies.ts`、`store.ts`、`panel.ts` | 置き換え（既定のコネクターの `src/mail/host/senders/`、Remote、送信元ポリシーのページ）       |
| `answers.ts`                          | 残して変える。`host/inquiries/answers.ts`。`hub.inquiries` をボットとチャンネルに配る（5 章） |
| `domain.ts`（`dsh_bot_senders`）      | 移行のためだけに読む                                                                          |

`workspace-connectors/` は全部置き換える（基盤の Workspace の使い手 `src/host/workspace-kind.ts`、`workspace-files.ts`、`workspace-write.ts`、`workspace-process.ts`、`host-tools.ts`、`approval.ts`）。`approval.ts`、`ask.ts`、`files.ts`、`panel.ts`、`runner.ts`、`surface.ts`、`texts.ts`、`tools.ts`、`write.ts` の 9 つ。

そのほかの Host のファイル。

| ファイル                                                                                           | 印                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp-servers.ts`（MCP の backend を受ける口）                                                      | 消す（MCP は基盤の作り方 `mcp`）                                                                                                                                                                                                                                                                  |
| `secret-record.ts`                                                                                 | 残す（保管庫、チャンネル、Web が使う）。移行が古い記録を読むのにも使う                                                                                                                                                                                                                            |
| `settings/areas/connectors.ts`（ボット自身が設定を変える口）                                       | 残して変える。`hub.entries.resolve` と `setOverride`、bot-core のイベントの届け方の表を読み書きする                                                                                                                                                                                               |
| `channels/hub.ts`                                                                                  | 残して変える。送信元の問い合わせを汎用の問い合わせに替える                                                                                                                                                                                                                                        |
| `main-view/panel.ts`                                                                               | 残す（台帳の `ConnectorActionView` を読むだけ。形は変えない）                                                                                                                                                                                                                                     |
| `prompt/facts.ts`                                                                                  | 残して変える。ボットのコネクターを `hub.entries.resolve` と `hub.readiness` から作る                                                                                                                                                                                                              |
| `registry.ts`                                                                                      | 残して変える。作成時のコネクターを `host/target/creation.ts` に渡す                                                                                                                                                                                                                               |
| `remote.ts`                                                                                        | 残して変える。`BotConnectorsRemoteService`、`BotConnectionsRemoteService`、`BotMcpServersRemoteService`、`BotSendersRemoteService`、`WorkspaceConnectorsRemoteService` を消す。`BotConnectorActionsRemoteService` は残す。`BotConnectorStreamsRemoteService` は残して、中身を `hub.panels` にする |
| `environment-spec/store.ts`、`environment-spec/panel.ts`                                           | 残して変える。`needs(botId)` の元を `host/target/admission.ts` にする                                                                                                                                                                                                                             |
| `feedback/panel.ts`、`main-input/panel.ts`、`peers/panel.ts`、`spaces/panel.ts`、`vaults/panel.ts` | 残して変える。`RemoteCaller` の import を `host/approvals/approvals.ts` に直す。`vaults/panel.ts` は「ログインを使えるコネクター」の元を `hub.catalog()` に替える（G7）                                                                                                                           |
| `notices/*`、`heartbeat/*`                                                                         | 残す（中身は変えない。heartbeat の待ちの数の元だけ `index.ts` で受け箱に替える）                                                                                                                                                                                                                  |

`core/src/index.ts`（5923 行）は、上の全部を組み立てている。コネクターに関わる部分（`createConnectionAccess` から `createConnectorOwnTools` まで、`createWorkspace*`、`createSender*`、`createEventPoller`、OAuth の callback の route）は消し、`host/target/wiring.ts`、`host/approvals/wiring.ts`、`host/inbox/wiring.ts`、`host/migration/wiring.ts` に分けてから組み直す（9 章の B1 で最初にやる）。

### 1.2 bot-core のルートの契約、行、MCP

| ファイル                                                                                                                                                                      | 印                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/connector-contract.ts`（`BotConnector`、プロバイダー、ツール、実行の文脈）                                                                                          | 消す。代わりは基盤の `@loutres/dsh-connectors/contract`。ボット専用の能力の型（`BotEnvironment` など）は `core/src/capabilities-contract.ts` に新しく書き、module augmentation で `Capabilities` に足す                                                                                                                                                                                                                                                                                                                                                             |
| `core/src/connection-sign-in-contract.ts`（サインインの slot）                                                                                                                | 置き換え（基盤の slot `connectorHub.account.signIn`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `core/src/connector-panel-contract.ts`（`bot-core.connector.panel` の slot）                                                                                                  | 残して変える。`ConnectorPanelProps.connector` を `BotConnectorView` から基盤の panel の見え方に替える（G5）                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `core/src/contract.ts`（`Bot` の型）                                                                                                                                          | 残して変える。`registerConnector`、`connectors`、`forgetConnector`、`registerConnectionProvider`、`connectionProviders`、`forgetConnectionProvider`、`connectorStates`、`configureConnector`、`retryConnector`、`onConnectorStateChange`、`connectorPermissions`、`setConnectorPermission`、`registerMcpServers`、`connectionClient`、`registerConnectionClient`、`forgetConnectionClient`、`openConnection`、`connectorEnvironment`、`connectorConnections` を消す。`connectorActions`、`onConnectorActionChange` は残す。`registerConnectorMinimum` を足す（2.5） |
| `core/src/service.ts`                                                                                                                                                         | 残して変える（上と同じメンバー）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `core/src/internal.ts`                                                                                                                                                        | 残して変える。`WATCH_CONNECTOR_TOOLS`、`CONNECTOR_TOOLS_AVAILABLE`、`CALL_CONNECTOR_TOOL` は残し、中身を `TargetSurfaceView` にする                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `core/src/channel-contract.ts`                                                                                                                                                | 残して変える（5 章）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `core/src/plugins/connectors.ts`（行 `env-bot-core-connectors`）                                                                                                              | 残して変える。基盤の `ToolOutcome` を DSH のツールの出力にする                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `core/src/mcp/`（`client.ts`、`event-stream.ts`、`http.ts`、`messages.ts`、`protocol.ts`、`schema.ts`、`session.ts`、`stdio.ts`、`transport.ts`）と `core/src/modules/mcp.ts` | 置き換え（基盤の `@loutres/dsh-connectors/mcp`）。`package.json` の `./mcp` の export も消す                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `core/src/host/preset/compose.ts`（`CONNECTORS_ROW_ID`）                                                                                                                      | 残す                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### 1.3 bot-core の shared（`core/src/shared/`）

| ファイル                         | 印                                                                                                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connections.ts`                 | 置き換え（基盤の `contract/connections.ts`）。`ConnectorEventDelivery` だけ `shared/inbox.ts` に移す                                                                                                                                                                                                 |
| `connectors.ts`                  | 大半を置き換え（基盤の contract）。残すのは台帳の型（`ConnectorAction`、`ConnectorActionView`、`ConnectorDecision`、`ConnectorDecisionResult`、`BotConnectorActionsApi`）とセッションの区別（`CONNECTOR_SESSIONS`、`CONNECTOR_SESSION_KINDS`）。`shared/approvals.ts` と `shared/target.ts` に分ける |
| `senders.ts`                     | 置き換え（既定のコネクターの `src/mail/shared/senders.ts`）。チャンネルの問い合わせの型は `shared/inquiries.ts` に新しく書く                                                                                                                                                                         |
| `mcp-servers.ts`、`mcp-input.ts` | 置き換え（基盤の `src/shared/mcp-server.ts`、`mcp-tools.ts`）                                                                                                                                                                                                                                        |
| `workspace-connectors.ts`        | 置き換え（基盤の Remote と Workspace のページ）                                                                                                                                                                                                                                                      |
| `remote-contract.ts`             | 残して変える。`botConnectors`、`botConnections`、`botMcpServers`、`botSenders`、`workspaceConnectors` を消す。`botInquiries` を足す（5 章）                                                                                                                                                          |
| `vaults.ts`                      | 残す（`connectors` はコネクターの id の一覧のまま）                                                                                                                                                                                                                                                  |
| `environment.ts`                 | 残す（`BotEnvironmentMinimum`、`BotEnvironmentNeed`）                                                                                                                                                                                                                                                |

### 1.4 Remote

| Remote                                                    | 印                                                                               |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `botConnectors`（watch、configure、setPermission、retry） | 置き換え（`connectorHubEntries`）                                                |
| `botConnections`                                          | 置き換え（`connectorHubAccounts`）                                               |
| `botMcpServers`                                           | 置き換え（`connectorHubMcp`）                                                    |
| `botSenders`                                              | 置き換え（既定のコネクターの送信元ポリシーの Remote と `connectorHubInquiries`） |
| `workspaceConnectors`                                     | 置き換え（`connectorHubEntries`、`connectorHubAsks`）                            |
| `botConnectorActions`                                     | 残す（台帳のトレイ）                                                             |
| `botConnectorStreams`                                     | 残して変える（中身を `hub.panels` にする）                                       |
| `botInquiries`（新しい）                                  | 足す。ボットに見える問い合わせを Web のトレイに配る（5.3）                       |

OAuth の callback の route `/bot-core/oauth/callback` は消す。基盤の `/connector-hub/oauth/callback` が代わりになる（10 章の R1）。

### 1.5 bot-core の client（`core/src/client/`）

| 場所                                                                                                                                                                                                                                                                                                                                                                 | 印                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `accounts/` の 22 ファイル（`AccountRow.tsx` から `use-account-action.ts` まで）                                                                                                                                                                                                                                                                                     | 置き換え（基盤の `client/accounts/`）                                                                                      |
| `global-settings/ConnectionsSettings.tsx`                                                                                                                                                                                                                                                                                                                            | 置き換え（基盤の設定「コネクター」の「アカウント」タブ）                                                                   |
| `global-settings/GlobalSettingsScreen.tsx`、`sections.ts`、`attention.ts`、`flow.ts`、`DshSettingsPage.tsx`                                                                                                                                                                                                                                                          | 残して変える。アカウント、MCP、Workspace のコネクターの欄を外す。移行の結果の欄を足す（7.9）                               |
| `mcp-servers/` の 17 ファイル                                                                                                                                                                                                                                                                                                                                        | 置き換え（基盤の「+」→「MCP」、`client/mcp/`）                                                                             |
| `workspace-connectors/` の 8 ファイル（承認カードの引数 `ApprovalDetail.tsx` を含む）                                                                                                                                                                                                                                                                                | 置き換え（基盤の Workspace タブと `conversation.approval.detail`）                                                         |
| `settings/ConnectorsSection.tsx`、`ConnectorRow.tsx`、`ConnectorPage.tsx`、`ConnectorDetail.tsx`、`ConnectorTools.tsx`、`connector-saves.ts`、`connector-switch.ts`、`connectors-pages.ts`、`connectors-badge.ts`、`readiness-label.ts`、`permission-label.ts`、`ProviderRows.tsx`、`AccountsPage.tsx`、`AccountExceptions.tsx`、`SettingRow.tsx`、`failure-text.ts` | 置き換え（基盤の使い手のページ `ConnectorTargetPage`）                                                                     |
| `settings/SenderAccounts.tsx`、`SenderPolicyPage.tsx`                                                                                                                                                                                                                                                                                                                | 置き換え（既定のコネクターの送信元ポリシーのページ）                                                                       |
| `settings/builtin.ts`、`SettingsScreen.tsx`、`flow.ts`                                                                                                                                                                                                                                                                                                               | 残して変える。「コネクター」欄を `ConnectorTargetPage` を描く 1 つの欄にする（6.2）                                        |
| `senders/inquiries.ts`、`InquiryCard.tsx`、`model.ts`、`texts.ts`                                                                                                                                                                                                                                                                                                    | 残して変える。`client/inquiries/` に移し、汎用の問い合わせ（題、本文、選択肢）を描く                                       |
| `approvals/`（`ActionCard.tsx`、`actions-model.ts`、`ActionsPanel.tsx`、`follow.ts`、`hub.ts`、`use-decision.ts`、`view.ts`、`waiting.ts`）                                                                                                                                                                                                                          | 残す。`ActionsPanel.tsx` だけ、送信元の問い合わせを汎用の問い合わせに替える                                                |
| `main-view/ApprovalCard.tsx`、`main-view/client.ts`                                                                                                                                                                                                                                                                                                                  | 残す                                                                                                                       |
| `connector-panels/`（`ConnectorPanel.tsx`、`ConnectorRequests.tsx`、`entries.ts`、`face.ts`、`icons.ts`、`places.ts`、`stream.ts`）                                                                                                                                                                                                                                  | 残して変える。panel の一覧と状態の元を `hub.panels` にする（G5）                                                           |
| `connections-model.ts`、`connections-view.ts`、`connectors-model.ts`、`connectors-hub.ts`、`connector-form.ts`、`connector-preparing.tsx`、`connector-shown.ts`、`connector-tools.ts`                                                                                                                                                                                | 消す                                                                                                                       |
| `creation-options.ts`、`creation/BotCreationFields.tsx`、`creation/use-creation-form.ts`                                                                                                                                                                                                                                                                             | 残して変える（オプションの元を bot-core の Remote `bots.creationOptions` のままにし、その中身を `hub.catalog()` から作る） |
| `onboarding/SetupPages.tsx`、`onboarding/parts.tsx`、`onboarding/client.ts`                                                                                                                                                                                                                                                                                          | 残して変える。アカウントの手順を基盤のアカウントのページにする（G10）                                                      |
| `shell/BotSessionShell.tsx`、`shell/face.ts`、`shell-menu.ts`                                                                                                                                                                                                                                                                                                        | 残して変える（panel と問い合わせの元）                                                                                     |
| `vaults/text.ts`、`vaults/model.ts`                                                                                                                                                                                                                                                                                                                                  | 残す（`approvals/follow` と `ConnectorText` の型だけを使う。型の import 先は直す）                                         |
| `wiring/settings.ts`、`wiring/global-settings.ts`、`wiring/mcp-servers.ts`、`wiring/workspace-connectors.ts`、`wiring/approval-detail.ts`                                                                                                                                                                                                                            | `wiring/mcp-servers.ts`、`wiring/workspace-connectors.ts`、`wiring/approval-detail.ts` は消す。ほかは残して変える          |
| `wiring/connector-panels.ts`、`wiring/shell.ts`、`wiring/main-view.ts`、`wiring/dialogs.ts`、`wiring/onboarding.ts`、`wiring/screens.ts`                                                                                                                                                                                                                             | 残して変える                                                                                                               |
| `i18n-connections.ts`、`i18n-mcp-servers.ts`、`i18n-workspace-connectors.ts`                                                                                                                                                                                                                                                                                         | 消す                                                                                                                       |
| `i18n-senders.ts`                                                                                                                                                                                                                                                                                                                                                    | 残して変える（`i18n-inquiries.ts`。チャンネル名などの言葉だけ残る）                                                        |
| `styles-connections.ts`、`styles-connectors.ts`                                                                                                                                                                                                                                                                                                                      | 消す（基盤の `client/styles.ts`）                                                                                          |
| `styles-approvals.ts`、`styles-connector-panels.ts`                                                                                                                                                                                                                                                                                                                  | 残す                                                                                                                       |
| `remote.ts`、`store.ts`、`index.tsx`、`styles.ts`、`upstream.ts`                                                                                                                                                                                                                                                                                                     | 残して変える（消した Remote と styles を外す）                                                                             |
| `channels-shared/model.ts`、`feedback/model.ts`、`groups/model.ts`、`main-input/model.ts`、`models/feed.ts`、`spaces/feed.ts`、`managed-sessions.ts`、`workspaces.ts`、`main-view/model.ts`                                                                                                                                                                          | 残す（`approvals/follow` を使うだけ）                                                                                      |

### 1.6 保存の domain

| domain                                                                                                                               | 表                                                                                  | 印                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `dsh_bot_connections`（v4）                                                                                                          | `connections`、`grants`、`clients`、`removals`、`workspace_grants`                  | 移行で読み、そのあと読むだけで残す（7 章）                                                                                     |
| `dsh_bot_connectors`（v3）                                                                                                           | `actions`、`permissions`、`settings`、`workspace_settings`、`workspace_permissions` | 同上。`actions` は新しい `dsh_bot_approvals` に写す                                                                            |
| `dsh_bot_connector_events`（v1）                                                                                                     | `events`、`cursors`                                                                 | 同上。未読の `events` は新しい `dsh_bot_events` に写す                                                                         |
| `dsh_bot_senders`（v1）                                                                                                              | `policies`、`inquiries`、`migrations`                                               | 同上                                                                                                                           |
| `dsh_bot_mcp`（v1、dsh-bots の `connector-mcp` が持っていた）                                                                        | `servers`                                                                           | 同上。schema は bot-core の `host/migration/legacy/mcp-domain.ts` に写す                                                       |
| `dsh_bot_approvals`（新しい、v1）                                                                                                    | `actions`                                                                           | 足す。台帳                                                                                                                     |
| `dsh_bot_events`（新しい、v1）                                                                                                       | `events`、`marks`、`deliveries`                                                     | 足す。受け箱、ストリームごとの読んだ位置、届け方                                                                               |
| `dsh_bot_platform_migration`（新しい、v1）                                                                                           | `steps`、`marker`                                                                   | 足す。移行の印                                                                                                                 |
| `dsh_bot_discord`（v5）                                                                                                              | `inquiry_cards`                                                                     | 残して変える。キーは `<botId>:<inquiryId>` のまま、問い合わせの id が基盤のものになる                                          |
| credential の記録 `bot-core/connection-<id>`、`bot-core/oauth-client-<provider>`、`bot-core/credential-<id>`、`bot-core/secret-<id>` |                                                                                     | 移行で読み、そのあと残す。`bot-core/vault-*`、`bot-core/channel-*`、`bot-core/shared-channel-*`、`bot-core/web-*` は関係しない |

### 1.7 bot-core のテスト（`core/test/`）

消すもの（基盤のテストが同じことを確かめている）:

- アカウント: `connections.test.ts`、`connections-attempt-view.test.ts`、`connections-client.test.ts`、`connections-credential-client.test.ts`、`connections-credential.test.ts`、`connections-forget.test.ts`、`connections-managed-lifecycle.test.ts`、`connections-managed.test.ts`、`connections-named.test.ts`、`connections-oauth.test.ts`、`connections-secret.test.ts`、`connections-upgrade.test.ts`、`connection-track.test.ts`、`connections-support.ts`、`credential-support.ts`、`sign-in-again.test.ts`、`sign-in-ui.test.ts`、`grant-access.test.ts`、`grant-access-client.test.ts`、`account-exceptions.test.ts`
- コネクターの登録と設定: `connector-form.test.ts`、`connector-forget.test.ts`、`connector-subjects.test.ts`、`connector-tool-meta.test.ts`、`connectors-client.test.ts`、`connectors-fit.test.ts`、`connectors-lifecycle.test.ts`、`connectors-model.test.ts`、`connectors-panel.test.ts`、`connectors-remote-watch.test.ts`、`connectors-requirements.test.ts`、`connectors-row.test.ts`、`support/connectors-client.ts`
- MCP: `mcp-client.test.ts`、`mcp-http.test.ts`、`mcp-input.test.ts`、`mcp-schema.test.ts`、`mcp-stdio.test.ts`、`mcp-servers-client.test.ts`、`mcp-servers-model.test.ts`、`mcp-servers-oauth-client.test.ts`、`mcp-servers-oauth-model.test.ts`、`mcp-servers-remote.test.ts`、`mcp-servers-stdio-model.test.ts`、`support/mcp.ts`、`support/mcp-servers.ts`、`support/mcp-servers-client.ts`
- 送信元ポリシー: `senders.test.ts`、`senders-verification.test.ts`、`sender-policy-page.test.ts`、`events-visibility.test.ts`
- Workspace: `workspace-approval-detail.test.ts`、`workspace-connector-approval.test.ts`、`workspace-connector-files.test.ts`、`workspace-connectors-client.test.ts`、`workspace-connectors-panel.test.ts`、`workspace-connectors-remote.test.ts`、`workspace-connectors-scope.test.ts`、`workspace-connectors.test.ts`、`workspace-connector-stores.test.ts`、`workspace-connector-write-sh.test.ts`、`workspace-connector-write.test.ts`、`support/workspace-connectors.ts`
- schema の snapshot: `__snapshots__/connections-domain.schema.snap`、`connectors-domain.schema.snap`、`events-domain.schema.snap`、`senders-domain.schema.snap`（古い domain は `host/migration/legacy/` に写すので、その schema の snapshot は `migration-legacy-domains.schema.snap` 1 つにまとめて残す）

書き直すもの（同じ観点を新しい形で確かめる）:

- 使い手の種類: `connector-sessions.test.ts` → `target-sessions.test.ts`、`connector-tools.test.ts` → `target-surface.test.ts`、`connector-environment-write-sh.test.ts` → `target-capabilities.test.ts`、`creation-options.test.ts`、`connectors-creation.test.ts` → `target-creation.test.ts`、`environment-spec.test.ts`（下限の元）
- 台帳: `connectors-broker.test.ts` → `approvals-broker.test.ts`、`connectors-approvals.test.ts` → `approvals.test.ts`、`managed-approval.test.ts`
- イベント: `events.test.ts` → `inbox.test.ts`、`heartbeat.test.ts`、`spaces-events.test.ts`
- panel: `connector-panels.test.ts`、`connector-panel-view.test.ts`、`connectors-streams.test.ts`
- 保管庫: `vaults-connector.test.ts`
- チャンネル: `channels-hub.test.ts`、`channels-model.test.ts`、`channels-support.ts`
- 画面: `settings-screen.test.ts`、`settings-bot.test.ts`、`bot-settings.test.ts`、`shell-menu.test.ts`、`bot-shell.test.ts`、`global-ui.test.ts`、`onboarding.test.ts`
- 組み立て: `apply.test.ts`、`service.test.ts`、`registry.test.ts`、`storage-names.test.ts`、`storage-closed.test.ts`、`prompt-scope.test.ts`、`bot-prompt-parts.test.ts`、`main-tools.test.ts`、`notices.test.ts`、`managed-session-notices.test.ts`、`support/storage.ts`、`support/tools.ts`、`support/environment.ts`、`support/tool-pipeline.ts`
- 新しく足すもの: `migration-*.test.ts`（7 章の表ごと）、`approvals-domain.schema.snap`、`events-domain.schema.snap`（新しい `dsh_bot_events`）、`migration-domain.schema.snap`

`connector` を名前に含むがコネクターと関係しないテスト（`main-view-*.test.ts`、`peers-authority.test.ts` など）は、import 先が変わったときだけ直す。

### 1.8 dsh-bots の行（`bots/src/`）

| 場所                                                                                                                                                                                                             | 印                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connector-google/`（20 ファイル）、`rows/connector-google/`                                                                                                                                                     | 置き換え（既定のコネクターの `google`、`gmail`、`gcal`、`gdrive`）                                                                                                |
| `connector-outline/`、`rows/connector-outline/`                                                                                                                                                                  | 置き換え（`outline-provider`、`outline`）                                                                                                                         |
| `connector-redmine/`、`rows/connector-redmine/`                                                                                                                                                                  | 置き換え（`redmine-provider`、`redmine`）                                                                                                                         |
| `connector-proton/`、`rows/connector-proton/`、`scripts/connector-proton/`                                                                                                                                       | 置き換え（`proton-provider`、`proton`）。Bridge のデータの置き場所 `<DSH home>/bot-connector-proton` は既定のコネクターも同じ場所を使うので、そのまま引き継がれる |
| `connector-mcp/`（19 ファイル）、`rows/connector-mcp/`                                                                                                                                                           | 置き換え（基盤の作り方 `mcp`）                                                                                                                                    |
| `mail/`（26 ファイル）、`rows/mail/`、export `./mail`、`./mail/imap`                                                                                                                                             | 置き換え（既定のコネクターの `mail`）                                                                                                                             |
| `connector-desktop/`、`rows/connector-desktop/`                                                                                                                                                                  | 残して変える。`hub.registerConnector`、`requires: { capabilities: ["bot.environment", "bot.vault"], targetKinds: ["bot"] }`                                       |
| `connector-browser/`、`rows/connector-browser/`、`scripts/connector-browser/`                                                                                                                                    | 残して変える。`requires.connectors: ["desktop"]`。MCP のクライアントを `@loutres/dsh-connectors/mcp` に替える                                                     |
| `discord/host/senders/`（`custom-id.ts`、`domain.ts`、`presenter.ts`、`records.ts`、`render.ts`、`texts.ts`）、`discord/host/bridge.ts`、`discord/host/channel.ts`、`discord/host/domain.ts`、`discord/index.ts` | 残して変える。`discord/host/inquiries/` にし、汎用の問い合わせのカードにする                                                                                      |
| `discord/host/actions/`、`matrix/host/actions/`                                                                                                                                                                  | 残す（承認のカード）                                                                                                                                              |
| `matrix/host/bridge.ts`、`matrix/host/channel.ts`、`matrix/host/cards/`                                                                                                                                          | 残して変える。問い合わせを出す（今は断っている）                                                                                                                  |
| `vm/`                                                                                                                                                                                                            | 残す（VM の environment を bot-core に渡す。コネクターには直接触らない）                                                                                          |
| `ui/profile/upgrade.ts`、`legacy-rows.ts`                                                                                                                                                                        | 残す（10 章の Q5 で変えるかを決める）                                                                                                                             |
| `web/`、`vault-1password/`、`vault-bitwarden/`                                                                                                                                                                   | 残す                                                                                                                                                              |

### 1.9 dsh-bots のテスト（`bots/test/`）

- 消す: `connector-google/`（7）、`connector-outline/`（10）、`connector-redmine/`（11）、`connector-proton/`（20）、`connector-mcp/`（13）、`mail/`（26）。既定のコネクターと基盤に同じテストがある。
- 書き直す: `connector-desktop/`（19）、`connector-browser/`（10）、`discord/senders.test.ts`（→ `inquiries.test.ts`）、`discord/pending.test.ts`、`discord/bridge.test.ts`、`discord/support.ts`、`discord/__snapshots__/discord-domain.schema.snap`、`matrix/bridge.test.ts`、`matrix/support.ts`（問い合わせのカードを足す）。
- 残す: `vm/`、`ui/`、`web/`、`vault-*/`、`discord/actions.test.ts` などの承認のテスト。

### 1.10 リポジトリの直下

| 場所                                                                                                                                                                                       | 印                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/packages.test.ts`（行の一覧）、`test/packages-bundle.test.ts`、`test/packages-pack.test.ts`                                                                                          | 残して変える（消した行を外し、基盤と既定のコネクターの行を足す）                                                                                                                                                                       |
| `test/fixtures/lint/packages/`、`test/fixtures/lint.expected.json`                                                                                                                         | 残して変える（消した行のぶん）                                                                                                                                                                                                         |
| `tsconfig.json`、`vitest.config.ts`                                                                                                                                                        | 残して変える（`@loutres/dsh-bot-core/mcp` の paths と alias を消す）                                                                                                                                                                   |
| `dev/connector-probe/`、`dev/fake-vault/`                                                                                                                                                  | 残して変える（`hub.registerConnector` で登録する）                                                                                                                                                                                     |
| `dev/fake-mcp/`、`dev/fake-google/`、`dev/fake-proton-bridge/`                                                                                                                             | 消す。使っていたテスト（MCP、Google、Proton）は dsh-bots から無くなる。dsh-connectors には `dev/` が無く、テストの偽物は `packages/*/test/support/` に置いている。残るテスト（ブラウザなど）が使っていないことを B6 で確かめてから消す |
| `scripts/release/registry.mjs`                                                                                                                                                             | 残して変える（基盤が npm にあることを確かめる。8.6）                                                                                                                                                                                   |
| `docs/specs/bot-connectors.md`、`workspace-connectors.md`、`bot-connector-mcp.md`、`bot-connector-gdrive.md`、`bot-connector-outline.md`、`bot-connector-redmine.md`、`bot-mail-proton.md` | 冒頭に「基盤に移った」と書き、基盤の設計を指す。中身は消さない                                                                                                                                                                         |
| `packages/dsh-bot-core/README.md`、`packages/dsh-bots/README.md`、`README.md`、`CONTRIBUTING.md`                                                                                           | 残して変える                                                                                                                                                                                                                           |

## 2. 使い手の種類 `bot`

### 2.1 置き場所

bot-core に `host/target/` を作る。

| ファイル          | 中身                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| `kind.ts`         | `TargetKind` を作り、`hub.registerTargetKind` で登録する。`TargetKindHandle` を持つ               |
| `capabilities.ts` | `TargetCapabilities`。今の `connectors/environment.ts` と保管庫の `forRun` から作る               |
| `admission.ts`    | `admit`。コネクターの id ごとの VM スペックの下限の表と、ボットのスペック                         |
| `escalation.ts`   | `escalate`。仲間のボットの発言を受けたターンか                                                    |
| `sessions.ts`     | ボットのセッションの種類から区別（`main` / `working` / `bot`）を求める                            |
| `surface.ts`      | `handle.surface(target)` を購読し、bot-core のツールを足して、行 `env-bot-core-connectors` に渡す |
| `images.ts`       | `ConnectorCaller.admitImage`                                                                      |
| `creation.ts`     | 作成時のオプション `workstation`                                                                  |
| `wiring.ts`       | 上を組み立てる。`index.ts` からはここだけを呼ぶ                                                   |

登録は bot-core の行の `apply` の中で、ボットの記録（`dsh_bots`）を読み終えたあとに 1 回だけ行う。`kinds.register` は登録した時点の `list()` を覚え、あとで `list()` から消えたボットの置き場所と上書きを消す（基盤の `host/kinds.ts` の `sweep`）。そのため、ボットを読み終える前に登録してはいけない（10 章の R4）。

### 2.2 メンバーごとの対応

| メンバー               | 中身                                                                                                            | 今のコード                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | `"bot"`                                                                                                         |                                                                                                                                                          |
| `name`                 | `{ en: "Bot", ja: "ボット" }`                                                                                   |                                                                                                                                                          |
| `ownsScope`            | `true`                                                                                                          |                                                                                                                                                          |
| `surface`              | `{ kind: "self" }`                                                                                              |                                                                                                                                                          |
| `approval`             | `{ kind: "deferred", broker }`。broker は `host/approvals/broker.ts`（4 章）                                    | `connectors/broker.ts`                                                                                                                                   |
| `sessionClasses`       | `main`（Main）、`working`（Main、Web、任された作業、予定）、`bot`（ボットのすべてのセッション）                 | `shared/connectors.ts` の `CONNECTOR_SESSIONS`、`CONNECTOR_SESSION_KINDS`                                                                                |
| `list()`               | 消していないボット。`{ kind: "bot", id, title: ボットの名前 }`                                                  | `registry`、`table`                                                                                                                                      |
| `subscribe`            | ボットの追加、名前の変更、削除、環境の世代の変化、VM スペックとコネクターの下限の変化、環境のサービスの変化     | `table.subscribe`、`environments.subscribe`、`realizer.subscribe`、`specStore.subscribe`、`connectorMinimums.subscribe`、`environmentServices.subscribe` |
| `capabilities(target)` | `keys` は `files.read`、`files.write`、`process`、`bot.environment`、`bot.vault`、`bot.identity`。`open` は 2.3 | `connectors/environment.ts`、`connectors/runs.ts` の `vault`、`createConnectorRuns` の `bot`                                                             |
| `generation(target)`   | `environmentState(botId)` が ready なら `<revisionToken>:<世代>`、それ以外は `undefined`                        | `index.ts` の `environmentState`、`environmentGenerations`                                                                                               |
| `admit(request)`       | `request.connector` の下限が無ければ通す。あれば `environmentShortfall(下限, specStore.get(botId))` で断る      | `shared/connectors.ts` の `connectorSwitchBlock` のスペックの部分、`connectors/needs.ts`                                                                 |
| `escalate(request)`    | `request.sessionId` のターンが仲間のボットの発言を受けていれば `ask`、それ以外は `request.permission`           | `connectors/broker.ts` の `deps.peerTurn(call.sessionId)`                                                                                                |

ボットを消したときは `handle.removed({ kind: "bot", id })` を呼ぶ（今の `host/cleanup.ts` の流れに足す）。基盤がそのボットの置き場所、上書き、承認待ちを消す。bot-core はそのあと、台帳と受け箱からそのボットの分を消す。

### 2.3 能力

ボット専用の能力は `core/src/capabilities-contract.ts` に書き、`@loutres/dsh-bot-core` から出す。

```ts
declare module "@loutres/dsh-connectors/contract" {
  interface Capabilities {
    "bot.environment": BotEnvironmentAccess
    "bot.vault": BotVaultAccess
    "bot.identity": BotIdentity
  }
}
```

| 能力              | 中身                                                                                                                                                                        | 今のコード                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `files.read`      | `root` は VM の作業ディレクトリ。`readFile` は今の `BotConnectorFiles.readFile`                                                                                             | `connectors/environment.ts` |
| `files.write`     | `writeFile` は今の `BotConnectorEnvironment.writeFile`                                                                                                                      | 同上                        |
| `process`         | `location: "isolated"`。`review` はいつも `{ kind: "allowed" }`（VM の中なので Host の確認は要らない）。`spawn(spec, signal)` は今の `environment.spawn` に `signal` を渡す | 同上                        |
| `bot.environment` | `exec`、`spawn`、`readFile`、`writeFile`、`workspace`（今の `BotConnectorEnvironment` から `files` の重なりを除いたもの）                                                   | 同上                        |
| `bot.vault`       | 今の `BotVaultAccess`。`vaultAccess.forRun({ botId, connector, tool, sessionId, signal })` で開く                                                                           | `host/vaults/access.ts`     |
| `bot.identity`    | `{ id, name, language, timezone }`                                                                                                                                          | 今の `run.subject`          |

`bot.vault` は、`forRun` にツールの名前を渡し、実行が終わったら `release()` でログインの値を消す。基盤の `CapabilityScope` にはツールの名前も、実行が終わったことを知る手段も無い（G4）。

### 2.4 ツールの登録（surface）

行 `env-bot-core-connectors`（`core/src/plugins/connectors.ts`）はそのまま使う。中身は次のように変わる。

1. `host/target/surface.ts` が、ボットごとに `handle.surface({ kind: "bot", id })` を持ち、`subscribe` で変化を受ける。
2. `WATCH_CONNECTOR_TOOLS` は、`surface.tools()`（区別を渡さない＝全部）に、bot-core のツールを足したものを返す。bot-core のツールは次の 3 種類。
   - `<id>_events_list`、`<id>_events_ack`: ボットで有効で、定義に `events` があり、届け方が `off` でない足したものごと（3 章）。
   - `connector_pending_list`、`connector_pending_cancel`: いつも。
   - `<id>_accounts` は基盤が出すので、bot-core は足さない。
3. `CONNECTOR_TOOLS_AVAILABLE(botId, token, agentId)` は、Agent のセッションの種類から区別を求め、`surface.tools(区別)` の名前の集合を返す（bot-core のツールなら bot-core の規則）。
4. `CALL_CONNECTOR_TOOL` は、`surface.call({ sessionId, sessionClass, toolName, args, signal, caller })` を呼び、`ToolOutcome` を今の出力（`text`、`data`、`images`、`actionId`）にする。
   - `result`: 保管庫の見張り（`shieldContext`）を通してから返す。
   - `refused`: ツールのエラーにする（今の `throw new Error(reason)` と同じ）。
   - `pending`: 台帳の action の id を `actionId` に入れて返す（4.2）。
5. `WATCH_CONNECTOR_TOOLS` の通知は、ツールが変わっていなくても届く（イベントのポーリングの状態が変わるたびなど）。行は、名前、説明、引数のスキーマの中身をツールごとに比べ、変わったツールの定義だけを差し替える。変わっていないツールは定義のオブジェクトも保つ。DSH はステップの途中で差し替わったツールの呼び出しを断るため（docs/specs/bot-ptc.md「5. 隔離」）。
   - スキーマはオブジェクトの同一性で比べない。基盤は `<id>_accounts` のスキーマを一覧のたびに作り直す。
   - 使えるツールの判定（`CONNECTOR_TOOLS_AVAILABLE`）は、Agent の更新ごとに全体で 1 回だけ行う。

### 2.5 デスクトップとブラウザ

- どちらも `hub.registerConnector` で登録する。`bot` サービスは要らなくなるが、保管庫の部品（`bot.vaultKit()`）と下限の登録のために `bot` は inject したままにする。
- デスクトップ: `requires: { capabilities: ["bot.environment", "bot.vault"], targetKinds: ["bot"] }`、`sessions: { bot: "bot" }`。`preparation`、`attachment`、`panel`、`status` は今のまま形だけ直す。
- ブラウザ: 上に `requires.connectors: ["desktop"]` を足す。
- 「人がデスクトップを操作している間は、ブラウザの書き込みのツールを止める」規則（今の `operatedRequirement` と `userInControl`）は bot-core から消し、ブラウザのツールの中で確かめる。デスクトップの行は `DesktopControl` を小さな Cordis サービス `botDesktop` として出し、ブラウザの行はそれを inject する。どちらも dsh-bots の中なので、基盤にも bot-core にも出てこない。
- VM スペックの下限: bot-core の `Bot` に `registerConnectorMinimum(connectorId, minimum): Disposer` を足す。デスクトップの行が自分の下限をここに登録し、`admit` と、スペックを下げるときの検査（`environment-spec/store.ts` の `needs`）がこの表を読む。今は下限を宣言しているコネクターが無いので、デスクトップの値はこの作業で決める（10 章の Q6）。
- 作成時のオプション `workstation`: bot-core が `desktop` と `browser` の id を持つ。`hub.catalog()` に両方があるときだけ出す。作るときは、ボットが `list()` に出たあとで、`desktop`、`browser` の順に `hub.entries.add({ source: { id: "catalog", input: { connector } }, scope: { kind: "target", target: { kind: "bot", id } }, base: { accounts: [], settings: 既定値, permissions: {} } })` を呼ぶ。最初の VM スペックは、今と同じく下限の表から作る。

### 2.6 基盤に足りないもの

bot-core を公開の口だけで書くために、基盤（と既定のコネクター）に足すもの。どれも、ほかの使い手の種類にも意味があるように、`bot` という語を使わずに書く。足したら `CONTRACT_VERSION` を `0.2.0` にする。

**G1 セッションの区別の入れ子**

- 今の基盤は `definition.sessions[kind] === sessionClass` の一致だけを見る（`src/host/pipeline.ts` の `sessionClassMatches`、`sessionClassOffered`）。
- ボットの区別は入れ子になっている。`working` のコネクター（カレンダー、ドライブ）は Main からも呼べ、`bot` のコネクター（デスクトップ）はすべてのセッションから呼べる。一致だけでは、Main でカレンダーが使えなくなる。
- 足すもの: `SessionClass` に `within?: readonly string[]` を足す。区別 S のセッションは、コネクターが求める区別 R が S 自身か `S.within` に含まれるときに呼べる。ボットは `main.within = ["working", "bot"]`、`working.within = ["bot"]`。登録のときに、知らない id と循環を断る。

**G2 承認待ちの取り込み**

- `hub.imports` には足したもの、アカウント、OAuth のクライアントしか無く、承認待ちの記録（`pending_calls`）を作る口が無い。基盤の設計 10 章は「`token` は移行のときに作り直す」と書いているが、その口が無い。
- 足すもの: `ConnectorImports.pendingCall(imported: ImportedPendingCall): Promise<PendingCallImportResult>`。

```ts
interface ImportedPendingCall {
  readonly target: TargetRef
  readonly entryId: string
  readonly toolName: string
  readonly args: ConnectorJson
  readonly account?: string
  readonly preview: ConnectorPreview
  readonly snapshot?: ConnectorJson
  readonly sessionId?: string
  readonly sessionClass?: string
  readonly createdAt: number
  readonly ttlMs: number
}
type PendingCallImportResult =
  | { readonly ok: true; readonly token: ApprovalToken }
  | { readonly ok: false; readonly reason: ConnectorText }
```

- 基盤は、使い手の種類の id が呼んだ側のものか、足したものとツールがあるか、アカウントがその足したものの値にあるかを確かめる。

**G3 承認待ちを取り下げる**

- 基盤は、`broker.submit` が `pending` を返した記録を、期限か `runApproved` まで持ち続ける。bot-core は次のときに記録を捨てたいが、口が無い。
  - 同じ呼び出しがもう待っている（今の `pendingTwin`）。新しい token の記録は使わない。
  - `connector_pending_cancel` で取り消した。
  - 台帳で期限が切れた。
- `runApproved` に `reject` を渡すと捨てられるが、それは「人が断った」という意味で、結果の文も作られる。意味が違うので使わない。
- 足すもの: `TargetKindHandle.withdraw(token: ApprovalToken): Promise<void>`。その種類の記録だけを消す。無ければ何もしない。

**G4 能力を開く範囲**

- `CapabilityScope` は `target`、`entry`、`signal`、`sessionId` だけを持つ（`src/host/run.ts` の `capabilityOpener`）。
- 保管庫は、ログインを使った記録にツールの名前を残し（`VaultAccessContext.tool`）、実行が終わったら渡した値を消す（`VaultRun.release()`）。
- 足すもの:
  - `CapabilityScope.tool?: string`（ツールの短い名前。準備と常駐リソースでは無い）
  - `CapabilityScope.lifetime: AbortSignal`（その能力を開いた実行、準備、常駐リソースが終わったら基盤が abort する。`signal` は取り消しのための信号なので別にする）

**G5 パネルと状態を読む口**

- 定義は `panel` と `status` を宣言できるが、基盤には、ある使い手のパネルの一覧を読む口も、stream を開く口も、状態を読む口も無い。基盤の設計 8 章は「基盤が stream の Remote と枠を持ち、出す場所は使い手の種類の画面が決める」と書いているが、まだ無い。
- ボットのシェルは、デスクトップの画面（stream と uplink）、Main の上の「人の手が要る」印（`status.request`）、パネルの「操作中」（`status.operatedBy`）を使う。基盤の `ConnectorStatus` は `text` と `tone` だけで、この 2 つが無い。
- 足すもの（いちばん小さい形。Remote と枠は使い手の種類の側が持つ）:

```ts
interface ConnectorStatus {
  readonly text: ConnectorText
  readonly tone: "neutral" | "busy" | "warning"
  readonly request?: { readonly id: string; readonly reason: string; readonly since: number }
  readonly operatedBy?: "person"
}
interface PanelView {
  readonly entryId: string
  readonly connector: string
  readonly title: ConnectorText
  readonly icon: ConnectorIcon
  readonly presentation: "side" | "popover"
  readonly streams: readonly string[]
  readonly status?: ConnectorStatus
}
interface ConnectorPanels {
  list(target: TargetRef): readonly PanelView[]
  open(request: {
    readonly target: TargetRef
    readonly entryId: string
    readonly stream: string
    readonly uplink: AsyncIterable<ConnectorJson>
    readonly signal: AbortSignal
  }): AsyncIterable<ConnectorJson>
  subscribe(listener: (target: TargetRef) => void): Disposer
}
// ConnectorHub に readonly panels: ConnectorPanels
```

- `list` は、有効で ready の足したものだけを返す。`open` は、その足したものの常駐リソースと能力で `ConnectorStreamRun` を作る（基盤しか常駐リソースを持たないので、ここは基盤の仕事になる）。

**G6 stdio の MCP のアカウントごとの環境変数**

- 今の dsh-bots の stdio の MCP は `accountEnv`（アカウントごとに渡す環境変数の名前）を持ち、`secret` のプロバイダー `mcp-<id>` で値を保存する。
- 基盤の `McpStdioTransport` には `accountEnv` が無く、`src/host/mcp/provider.ts` は stdio にプロバイダーを作らない。基盤の設計 12.1 は `accountEnv` を書いているので、実装が設計に追いついていない。
- 足すもの: `McpStdioTransport.accountEnv: readonly string[]` と、それがあるときの `secret` のプロバイダー（フィールドは `accountEnv` の名前ごと）。値は環境変数として渡し、出力から伏せる（今の `connector-mcp/host/stdio.ts` の `redactions`）。
- これが無いと、`accountEnv` を使っている MCP サーバーを移せない。

**G7 カタログに要る能力を出す**

- 保管庫の画面は、ログインを使えるコネクター（今は `tool.vault === true` のツールを持つもの）を一覧にする。`hub.catalog()` の `CatalogItem` は id、名前、説明、アイコンだけで、要る能力が分からない。
- 足すもの: `CatalogItem.capabilities: readonly CapabilityKey[]`（コネクターと全ツールの `requires` を合わせたもの）。

**G8 解決した足したものの名前**

- system prompt にボットのコネクターの名前を出す（`host/prompt/facts.ts`）。`ResolvedEntry` には名前が無く、MCP の足したものの名前は `hub.catalog()` からも分からない。
- 足すもの: `ResolvedEntry.name?: ConnectorText`（定義が作れたときの `definition.name`）。

**G9 使い手の種類ごとの詳細ページの節**

- イベントの届け方（3.3）は、ボットのページでだけ足したものの詳細に出したい。`connectorHub.entry.section` のキーはコネクターの id か作り方の id なので、使い手の種類で足せない。
- 足すもの: keyed Slot `connectorHub.entry.targetSection`。キーは使い手の種類の id。props は `EntrySectionProps` と同じ。基盤は使い手のページ（`subject.kind === "target"`）で、その種類のキーの節を描く。

**G10 アカウントのページの部品**

- オンボーディング（`onboarding/SetupPages.tsx`）は、最初のアカウント（Google の OAuth のクライアントなど）をその場で設定させる。`@loutres/dsh-connectors/client` は使い手のページ（`ConnectorTargetPage`）しか出していない。
- 足すもの: `ConnectorAccountsPage`（今の `client/accounts/AccountsPage.tsx` を `ConnectorTargetPage` と同じく face で包んだもの）を export する。

**G11 環境が無いときの理由**

- `generation` が `undefined` だと、準備状態は「`<名前>` の環境は準備できていません」になる。今の bot-core は「VM を作っています」「VM が止まっています」など、理由を具体的に出している（`environments.status(botId).problem`）。
- 足すもの: `generation?(target): string | { readonly unavailable: string }`。小さな改善なので、無くても載せ替えはできる。

**G12 問い合わせの選択肢の上限**

- Discord はボタンの `custom_id` が 100 文字まで、1 行のボタンが 5 つまで。`InquiryChoice.id` には形と長さの決まりが無く、選択肢の数にも上限が無い。
- 足すもの: `INQUIRY_CHOICE_ID = /^[a-z][a-z0-9-]{0,31}$/` と `MAX_INQUIRY_CHOICES = 5` を契約に置き、`open` で検査する。

**G13 メールの取り込みの口（既定のコネクター）**

- `importPolicy` は Cordis のサービス `connectorDefaultMail` の中にあるが、それを型つきで取る公開の module が無い（`src/mail/service.ts` は export されていない）。bot-core は設計ルール 15 により公開の入口からしか import できない。
- 足すもの: `@loutres/dsh-connectors-default/mail-service`（`connectorDefaultMailOf(ctx)` と `MailImports` の型）。

足さないもの:

- イベントに送信元（`sender`）を載せること。送信元ポリシーの絞り込みは既定のコネクターのメールの部品が poll の中で済ませ、基盤に来るのは見せてよいイベントだけになる（`src/mail/host/senders/library.ts` の `events`）。bot-core はもう送信元を見ない。
- 使い手ごとの既読。受け箱は bot-core が持つ（3 章）。基盤の `EventRecord` は使い手によらない記録のままでよい。
- 古い callback の path を基盤に足すこと（R1）。

## 3. イベント

### 3.1 購読

- bot-core は `hub.events.subscribe({ targetKind: "bot", interests, deliver })` で 1 つだけ購読する。
- `interests()` は、ボット × 足したもののうち、次を全部満たすものを返す。
  - そのボットで有効（`hub.entries.resolve` の `active`）
  - 定義に `events` がある（`hub.events.streams(target)` に出る）
  - 届け方が `off` でない
- 届け方、ボットの追加と削除、有効化が変わったら `hub.events.interestsChanged("bot")` を呼ぶ。
- 基盤は、アカウントごとのストリーム（足したもの × アカウント）を poll し、記録に seq を振り、`deliver({ target, records })` で渡す。

### 3.2 受け箱

- bot-core の新しい domain `dsh_bot_events` に次の 3 つの表を置く。

| 表           | キー                                  | 中身                                                                                                                                     |
| ------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `events`     | `[botId, entryId, connectionId, key]` | id（`evt-…`）、`connector`、`kind`、`occurredAt`、`receivedAt`、`summary`、`ref`、`own`、`gap`、`state`（new / notified / acked）、`seq` |
| `marks`      | `[botId, entryId, connectionId]`      | 受け箱に入れた最後の seq                                                                                                                 |
| `deliveries` | `[botId, entryId]`                    | 届け方（`off` / `notify` / `queue`）                                                                                                     |

- `deliver` は起こすきっかけとしてだけ使う。受け取ったら、そのボットのストリームごとに `hub.events.read(stream, mark, limit)` で `mark` から先を読み、受け箱に入れ、`mark` を進める。起動したときも同じ読み方で追いつく。こうすると、`deliver` を受けたあとに止まっても取りこぼさない。
- `read` が `gap: true` を返したとき（基盤の保存は 500 件か 7 日まで）は、gap のイベントを 1 つ受け箱に入れる（今の `gap` と同じ扱い）。
- 受け箱に入れる前に保管庫の見張り（`shieldContext`）を通す（今は poll のときに通している）。
- `<id>_events_list` と `<id>_events_ack` は、今と同じく受け箱を読み書きする（`host/inbox/tools.ts`）。`<id>` は足したものの定義の id。
- 受け箱の古い記録を消す規則（ストリームごとの件数、既読の保存期間）は今の値のまま。

### 3.3 届け方

- 今は `dsh_bot_connectors.settings` の `events`（ボット × コネクター）にある。新しい置き場所は `dsh_bot_events.deliveries`（ボット × 足したもの）。
- 基盤の上書きには入れない。上書きの `settings` はコネクターが宣言した項目だけを受け付け、イベントの届け方はボットにしか意味が無いため。
- 初めの値: 足したものがボットで初めて有効になったとき、定義の `events.urgency` から決める。`immediate` なら `notify`、`batched` なら `queue`。今の Gmail、カレンダー、メールはどれも `queue` で、既定のコネクターではどれも `batched` なので、結果は変わらない。作成時のオプションで足したもの（デスクトップ、ブラウザ）にはイベントが無い。
- 画面: ボットのページの足したものの詳細に「イベント」の選択を出す（G9 の節）。ボット自身が変える口（`settings/areas/connectors.ts` の `events`）も残す。

### 3.4 Main への届け方と heartbeat

- `notify` のイベントは、今と同じく `EVENT_BATCH_MS` ごとにまとめて Main の notice にする（`host/inbox/delivery.ts`、`outbox.enqueue(botId, "event", notice)`）。アカウントの名前は `hub.accounts.connections()` から引く。
- `queue` のイベントは受け箱で待つ。heartbeat の「待っているもの」（`index.ts` の `waitingEvents`）は受け箱の未読を数える。
- 基盤の `urgency`（`immediate` / `batched`）は、基盤の poll の速さの目安で、bot-core の届け方とは別のもの。bot-core は初めの値を決めるのにだけ使う。

## 4. 承認

### 4.1 今の台帳と基盤の記録

|        | 今の台帳（`dsh_bot_connectors.actions`）                                                                                                                                                                                      | 基盤の記録（`dsh_connectors.pending_calls`）                                                                                           |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 持ち主 | bot-core                                                                                                                                                                                                                      | 基盤                                                                                                                                   |
| 中身   | id、ボット、コネクター、ツール、引数、プレビュー、snapshot、アカウント、セッション、作った時刻、期限、状態（pending → approved → executing → succeeded / failed / interrupted、rejected、expired、cancelled）、決めた人と場所 | token、使い手、足したもの、ツール、引数、アカウント、プレビュー、snapshot、セッション、区別、`waitMs`、`ttlMs`、作った時刻、使った時刻 |
| 役目   | 人に見せる、決めた記録を残す、Main に結果を知らせる                                                                                                                                                                           | 決まったあとに同じ呼び出しを安全に実行する                                                                                             |

両方を持つ。台帳は人に見せるための記録、基盤の記録は実行のための鍵になる。台帳の記録に `entryId` と `token` を足し、新しい domain `dsh_bot_approvals` の `actions` に置く。

### 4.2 流れ

1. 基盤が Ask と判断した呼び出しは、基盤が snapshot とプレビューを作り、記録を作ってから `broker.submit(call, signal)` を呼ぶ。
2. broker は次のことをする。
   - 同じボット、コネクター、ツール、アカウント、引数の pending があれば、それを使い、新しい token は `handle.withdraw` で捨てる（G3）。
   - 無ければ台帳に pending を作る。プレビューの前に「アカウント」（`call.account` の名前）と、仲間のボットの発言を受けたターンなら「仲間からの依頼」の欄を足す（今と同じ）。期限は `call.createdAt` 相当の今の時刻 + `call.ask.ttlMs`。
   - `call.ask.waitMs` まで待つ。そのあいだに決まって終われば、その結果を `result` で返す。決まらなければ `{ kind: "pending", message }` を返す（今の `awaitingReply`）。
3. 人が Web のトレイ、Main のカード、Discord、Matrix で決める（`recordDecision`。今のまま）。
4. 承認されたら、broker はその足したものがボットで ready になるのを `hub.readiness` で待ち、`handle.runApproved({ token, decision: { kind: "approve", at }, signal })` を呼ぶ。基盤の token は 1 回しか使えない（呼んだ時点で `usedAt` を書き、終わったら記録を消す）。準備中に呼んで失敗すると、やり直せない。そのため、ready を待つのは bot-core の仕事になる（今も `runApproved` は ready を待っている）。基盤の `runApproved` が ready を確かめているかは読んだ範囲では分からなかった（`resolveEntry` は `active` だけを見る）。
5. 結果を保管庫の見張りに通し、台帳を succeeded か failed にする。呼んだターンが結果を受け取っていなければ、Main に notice を出す（今の `attend` と `uncollected`）。
6. 断られたら、台帳を rejected にし、`runApproved` に `reject` を渡す（基盤の記録が消える）。取り消し（`connector_pending_cancel`）と期限切れは `handle.withdraw` で捨てる。
7. 起動したとき、executing のものは interrupted にする（今の `recover`）。approved のものは 4 から続ける。

### 4.3 変わらないもの

- `ConnectorActionView`、`ConnectorDecision`、`BotConnectorActionsApi`、チャンネルの `decide`、`pendingActions`、`openActions`、`connectorAction`。Web のトレイ、Main のカード、Discord と Matrix の承認のカードは触らない。
- `connector_pending_list`、`connector_pending_cancel` の出力。

### 4.4 今ある承認待ちの移し方

7.7 に書く。要点は、終わったものは台帳の履歴として写し、pending と approved のものは G2 で基盤の記録を作り直して token を台帳に入れる。

## 5. 問い合わせ

### 5.1 bot-core が配る

- 基盤の問い合わせ（`hub.inquiries`）には、どの使い手に見せるかの決まりが無い。持っているのは `context`（`entryId`、`connectionId`）だけ。
- bot-core が見せるボットを決める。ボット B に問い合わせ Q を見せるのは、次のどちらかのとき（基盤の画面の `inquiriesForPage` と同じ考え方）。
  - `Q.context.entryId` が B で解決した足したものにある。
  - `Q.context.connectionId` が B で解決した足したもののアカウントにある。
  - `context` が空なら、すべてのボットに見せる。
- `host/inquiries/answers.ts`（今の `senders/answers.ts`）が、`hub.inquiries.subscribe` を受けて、見せるボットのチャンネルに渡す。答えるときは `hub.inquiries.answer(id, choice, { surface, who })` を呼ぶ。答えてよい人の検査（`approvers`）は今のまま。

### 5.2 チャンネルの契約

`core/src/channel-contract.ts` を次のように変える。

| 今                                                            | 新しい                                             |
| ------------------------------------------------------------- | -------------------------------------------------- |
| `BotChannelCapabilities.senderInquiries?: true`               | `inquiries?: true`                                 |
| 出力 `{ kind: "sender-inquiry"; inquiry: SenderInquiryView }` | `{ kind: "inquiry"; inquiry: ChannelInquiryView }` |
| `answerSender(inquiryId, choice: SenderChoice, person)`       | `answerInquiry(inquiryId, choice: string, person)` |
| `pendingSenderInquiries(person)`                              | `pendingInquiries(person)`                         |
| `openSenderInquiries()`                                       | `openInquiries()`                                  |
| `senderInquiry(inquiryId)`                                    | `inquiry(inquiryId)`                               |

`ChannelInquiryView` は、題（言語を選んだ文字列）、本文、選択肢（id、ラベル、`tone`）、コネクターの名前、アカウントの名前、期限、状態（open / answered / expired / withdrawn と、答えた人と場所）。チャンネルは送信元ポリシーを知らない。

### 5.3 面ごと

- **Discord**: `discord/host/senders/` を `discord/host/inquiries/` にする。カードの custom id は `dshq:<inquiryId>:<choiceId>`（G12 の上限で 100 文字に収まる）。ボタンの色は `tone`（allow は緑、deny は赤、neutral は灰色）。`inquiry_cards` 表は形を変えない。古いカード（古い問い合わせの id）は、起動したときに「この問い合わせは終わりました」に書き換えて記録を消す。
- **Matrix**: 今は問い合わせを断っている（`bridge.ts` が例外を投げる）。`matrix/host/cards/` の部品で、本文と番号つきの選択肢のカードを出し、`!answer <番号>` か reaction で答える。承認のカード（`matrix/host/actions/`）と同じ答え方にする。
- **Web**: bot-core のトレイ（`client/approvals/ActionsPanel.tsx`）とボットのシェルに、Remote `botInquiries`（ボットに見える問い合わせの watch と answer）で出す。カードは `client/inquiries/InquiryCard.tsx`。基盤の設定ページの問い合わせの一覧（`connectorHub.page.notices` の `inquiries`）はそのまま出る。どちらで答えても同じ問い合わせが閉じる。

## 6. 画面

### 6.1 消すもの

bot-core の client から、アカウント、MCP、Workspace のコネクター、ボットのコネクターの一覧と詳細、送信元ポリシーの画面を消す（1.5 の表）。どれも基盤の設定「コネクター」（全体、Workspace、アカウントの 3 タブ）と、既定のコネクターが足す詳細の節が代わりになる。DSH 全体の設定の「アカウント」「MCP サーバー」「Workspace のコネクター」の欄は bot-core から無くなり、基盤の「コネクター」の 1 つの欄になる。

### 6.2 ボットの設定の「コネクター」欄

- `settings/builtin.ts` の「コネクター」欄は、`@loutres/dsh-connectors/client` の `ConnectorTargetPage` に `{ kind: "bot", id: bot.id }` を渡して描くだけにする。
- 見た目と操作は Workspace のページと同じ。グループは「全体」と「このボット」。全体のものはスイッチで上書きし、「このボット」に足したもの（デスクトップ、ブラウザ、ボットにだけ足した MCP）はそのまま並ぶ。
- 「+」→「コネクター」で、デスクトップやブラウザもこのボットに足せる。ボットの能力が足りないもの（ほかの使い手の種類にしか無い能力を要るもの）は押せない。
- イベントの届け方は G9 の節で、足したものの詳細に出る。
- 欄の右のバッジ（今の `connectors-badge.ts`、準備に失敗したものの数）は、`hub.readiness` を読む小さな Remote を bot-core に置くか、バッジを外すかを B5 で決める。バッジを外す案を勧める（基盤のページの中に同じ状態が出るため）。
- bot-core の client の `dsh.client.inject` に `@loutres/dsh-connectors` を足し、基盤の bundle を先に読み込ませる。`ConnectorTargetPage` は face が無いと「基盤が動いていない」と出すので、基盤の行が止まっているときもそのことが分かる。

### 6.3 アカウントと MCP

- アカウントは基盤の「アカウント」タブだけで扱う。ボットへの割り当ては、足したもののボットでの上書きの `accounts` になる（今の「割り当て」は無くなり、詳細ページのアカウントの選択になる）。
- MCP サーバーは「+」→「MCP」で足す。呼べるセッション（`main` / `working` / `bot`）は、入力の `sessions.bot` になる。
- オンボーディングのアカウントの手順は `ConnectorAccountsPage`（G10）を描く。

### 6.4 承認のトレイ

`client/approvals/` は残す。台帳の action の見え方は変えない。トレイの「問い合わせ」の部分だけ、5.3 の汎用のカードになる。

### 6.5 パネル

`client/connector-panels/` は残し、パネルの一覧と状態を `hub.panels`（G5）から作る Remote `botConnectorStreams` に替える。デスクトップの行の client（`connector-desktop/client/`）は slot `bot-core.connector.panel` に登録したまま。props の `connector` は `PanelView` にする。

## 7. 移行

### 7.1 いつ、どこで

- bot-core の行の `apply` の中、使い手の種類 `bot` を登録したあとに、`host/migration/` が 1 回だけ走らせる。
- 走る前に揃えるものは次のとおり。揃わないものがあれば、そこで待つ。時間で諦めて別のことをする fallback は書かない。待っている間は、何を待っているかを bot-core の全体の設定の「移行」欄とログに出す。
  - `connectorHub` があり、`hub.contract` が bot-core の求める範囲（8.4）
  - 作り方 `catalog` と `mcp`
  - 取り込むアカウントのプロバイダー（`google`、`outline`、`redmine`、`proton`、`mcp-<id>`）
  - 送信元ポリシーがあればサービス `connectorDefaultMail`
- 1 件ずつ印を残すので、途中で止まっても、次の起動で続きからやり直せる。

### 7.2 印

- `dsh_bot_platform_migration.steps`: キーは `<種類>:<id>`（`policy:<connectionId>`、`entry:<connector>`、`client:<provider>`、`connection:<id>`、`override:<kind>:<target>:<connector>`、`bot-entry:<botId>:<connector>`、`delivery:<botId>:<connector>`、`inbox:<botId>`、`action:<id>`）。値は `{ state: "done" | "skipped" | "waiting", entryId?, reason?, at }`。
- `dsh_bot_platform_migration.marker`: キー `done` に `{ version: 1, at, counts }`。全部の step が `done` か `skipped` になったら書く。
- 2 回目からの起動では `marker` があれば何もしない。古い domain も開かない。

### 7.3 順番

順番には理由がある。

1. 送信元ポリシー（7.6）。アカウントより先にする。既定のコネクターのメールの部品は、アカウントが増えると、ポリシーの無いアカウントに「聞く」のポリシーを作る（`library.ts` の `sync`）。先にアカウントを取り込むと、そのポリシーが先にでき、`importPolicy` が「もうある」で断る。`importPolicy` はアカウントがまだ無くても受け付ける。
2. 足したもの（全体のカタログ、全体の MCP、ボットの置き場所のデスクトップとブラウザ）と上書き（7.4、7.5）。アカウントの id は値の中に書くだけで、存在は確かめられないので、アカウントより先でよい。MCP の足したものができると、基盤がそのプロバイダー `mcp-<id>` を登録する。
   - `hub.imports.entry` は値の形（`checkEntryValues`、`checkOverride`）だけを確かめ、`enabled: true` の上書きに `requires`（ブラウザにはデスクトップ）や `admit`（スペックの下限）の検査をしない（`src/host/entry-imports.ts`）。今の状態をそのまま写すので、それでよい。今の状態が規則に合っていない（デスクトップがオフでブラウザがオン）ときは、写したあと解決の `blocks` に理由が出る。今の「保存されていた状態は断らない」規則と同じ。
3. OAuth のクライアント（7.5）。MCP のプロバイダーが 2 で登録されたあと。
4. アカウント（7.5）。
5. bot-core 自身のもの: 届け方、受け箱、台帳（7.7、7.8）。
6. `marker`。

### 7.4 足したものと上書き（表ごと）

**`dsh_bot_connectors.settings`（ボット × コネクター）と `workspace_settings`（Workspace × コネクター）**

- コネクター c について、ボットか Workspace の記録が 1 つでも `enabled: true` なら、全体に足したものを 1 つ作る。
  - `source`: `{ id: "catalog", input: { connector: c } }`
  - `scope`: `{ kind: "global" }`
  - `base`: `{ accounts: [], settings: {}, permissions: {} }`
  - `initially`: `{ bot: false, workspace: false }`
  - `createdAt`: c の記録のうち最も古い `updatedAt`
- c の記録ごとに、その使い手の上書きを `overrides` に入れる。
  - `enabled`: 記録が `enabled: true` のときだけ `true`。`false` のときは書かない（`initially` でオフ）。
  - `settings`: 記録の `values` をそのまま。
  - `permissions`、`accounts`: 下の 2 つの表から。
- デスクトップとブラウザはここでは扱わない（7.4 の最後）。
- 消えたボット、消えた Workspace の記録は写さない（取り込みが `override-target` で断る。step は `skipped`、理由つき）。
- c が全部の記録で `enabled: false` なら、何も作らない（設定値は失われる。7.10）。

**`dsh_bot_connectors.permissions`（ボット × コネクター × ツール × アカウント）と `workspace_permissions`**

- `connectionId` が無い記録は、上書きの `permissions[tool].permission`。
- `connectionId` がある記録は、`permissions[tool].accounts[connectionId]`。
- `tool` はツールの短い名前で、基盤の上書きのキー（`tool.name`）と同じ。

**`dsh_bot_connections.grants`（ボット × アカウント）と `workspace_grants`**

- 今の割り当てはコネクターではなくアカウントに付いている。新しい形では足したものごとの `accounts` になる。
- 足したもの c の、使い手 T の上書きの `accounts` は、T に割り当てたアカウントのうち、`connections.services` に c を含むもの（MCP なら provider が `mcp-<c の id の _ を - にしたもの>` のもの）。順は割り当てた時刻（`assignedAt`）の順。
- 割り当てがあるのに c の記録が無い使い手（アカウントだけ割り当てて、コネクターを有効にしていない）も、c に全体の足したものがあれば、`accounts` だけの上書きを書く。

**基盤をすでに使っていた人**

- 同じコネクターがもう全体にある（取り込みが `duplicate` で断り、`targets` が空）ときは、全体の値を変えず、使い手ごとに `hub.entries.setOverride` で上書きだけを書く。その使い手に上書きがもうあるときは書かない。
- 同じコネクターがある使い手の置き場所にある（`duplicate` の `targets` にその使い手がある）ときは、全体には足さない（足せない）。全体の足したものを作れないので、古い使い手（ボットか Workspace）ごとに、その使い手の置き場所に足したものを作る。対象は、そのコネクターを有効にしていたか、設定していた（権限か割り当てがある）使い手だけ。値はその使い手のものを `base` に入れる（`accounts`、`settings`、ツールごとの `permissions`。アカウントごとの権限はその使い手の上書きに入れる）。すでにその使い手の置き場所に同じコネクターの足したものがあるときは、その使い手を写さず `skipped` と理由（`this bot already has its own <connector> entry`、Workspace は `this workspace ...`）を残す。オフにしていただけの使い手には何も作らない。
- 使い手ごとに作った足したものの id は、同じ移行の中で覚えておき、受け箱の届け方、イベント、承認待ちの `entryId` に使う。
- どちらも step に `skipped` と理由を残し、7.9 の欄に出す。

**デスクトップとブラウザ**

- `settings` で `enabled: true` のボットごとに、そのボットの置き場所に足す（`scope: { kind: "target", target: { kind: "bot", id } }`）。値は `base` に入れる（`settings` は記録の `values`、`permissions` はツールごとの記録。アカウントは無い）。上書きは書かない。
- デスクトップを先にし、ブラウザをあとにする。

### 7.5 MCP、クライアント、アカウント（表ごと）

**`dsh_bot_mcp.servers`**

- サーバーごとに全体に足したものを 1 つ作る。`initially` はすべてオフ。
- `source`: `{ id: "mcp", input }`。`input` は次のように作る。
  - `id`、`name`、`auth`: そのまま
  - `transport`: HTTP は `{ kind: "http", url }`。stdio は `{ kind: "stdio", command, args, cwd, env, setup }` に、G6 のあとは `accountEnv` も入れる
  - `sessions`: `{ bot: <今の sessions> }`
- `state`: `{ config: { id, transport, auth }, phase: <今の state>, tools, oauth }`
  - `tools` は今の `definition.tools`。`permission` が無い使えるツールには、注釈から作る既定（`mcpToolPermission`）を入れる。`unusable` はそのまま。
  - `carried`（設定を変えたときに持ち越したツール）は写さない。基盤では `reviseState` が同じことをする。
- ボットと Workspace の上書きは 7.4 と同じ規則で、`dsh_bot_connectors` のその MCP の id の記録から作る。
- `accountEnv` が空でない stdio のサーバーは、G6 が基盤に入るまで取り込めない。G6 を入れてから出すので、移行のコードはこの場合を扱わない（G6 が無い基盤には 8.4 の版の検査で止まる）。
- `id` が基盤の `MCP_SERVER_ID`（24 文字まで）に合わないものは、取り込みが `invalid-input` で断る。step は `skipped`、7.9 に理由を出す。

**`dsh_bot_connections.clients` と credential の `bot-core/oauth-client-<provider>`**

- 1 件ずつ `hub.imports.client({ provider, clientId, authMethod, clientSecret, updatedAt })`。
- `client-exists` は、基盤にもう設定がある（基盤を先に使っていた）ということなので、上書きせず `skipped`。

**`dsh_bot_connections.connections` と credential**

- 1 件ずつ `hub.imports.connection(...)`。id は今のまま。
- `authority.kind` ごとに次のように作る。最初の版の記録（`authority` が無く `issuer`、`grantedScopes` がある）は、今の `currentConnectionRecord` と同じく OAuth として読む。

| 今           | 取り込み                                                  | 秘密の元                                                                   |
| ------------ | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| `oauth`      | `method: "oauth"`、`issuer`、`grantedScopes`、`grant`     | `bot-core/connection-<id>`（`refreshToken`、`scopes`、`subject`、`email`） |
| `managed`    | `method: "managed"`、`reference`                          | 無し（Proton Bridge のデータは同じ置き場所にある）                         |
| `credential` | `method: "credential"`、`server`、`parameters`、`secrets` | `bot-core/credential-<id>`                                                 |
| `secret`     | `method: "secret"`、`secrets`                             | `bot-core/secret-<id>`                                                     |

- `account.displayName` は `account.name` にする。`statusReason` が文字列なら `{ en }` にする。
- `id-exists` で、基盤の記録の provider が同じなら、前の起動で取り込み済みとみなして `done`。provider が違うなら `skipped` と理由。
- `provider-missing` は、そのプロバイダーの行がまだ読み込まれていない。`waiting` にして、`hub.accounts.subscribe` でプロバイダーが増えたらやり直す。プロバイダーの行を人が止めているなら、ずっと `waiting` のままで、7.9 にそう出る。
- `removals`（Bridge からの削除に失敗し、やり直しを待っている Proton のアカウント）は取り込みの口が無い。写さずに数を 7.9 に出す（10 章の Q7）。
- 秘密の値は、credential の記録から読んで `imports` に渡すあいだだけ持ち、渡したら捨てる。ログには出さない。

### 7.6 送信元ポリシー

**`dsh_bot_senders.policies`**

- アカウントごとに `importPolicy(connectionId, { unknown, rules })` を呼ぶ（G13 の口）。
- 規則の `origin` は次のように直す。
  - `{ kind: "web" }` → `{ surface: "web" }`
  - `{ kind: "channel", channelId, channelName, person }` → `{ surface: <チャンネルの種類（discord / matrix）>, who: person, place: channelName }`
- 「もうある」で断られたら、基盤のメールの部品が先にポリシーを作ったか、前の起動で取り込み済み。step に前の起動の `done` があれば `done`、無ければ `skipped` と理由。

**`dsh_bot_senders.inquiries`（聞いている途中の送信元と、止めているイベント）**

- 写さない。止めていたメールは受信箱に残っているので、ボットは読める。ただし、そのイベントは届かない。
- 数を 7.9 に出す。

**`dsh_bot_senders.migrations`** は読まない（前の移行の印）。

### 7.7 承認待ち（`dsh_bot_connectors.actions`）

- 全部を `dsh_bot_approvals.actions` に写す。id、状態、決めた人と場所、結果はそのまま。
- `entryId`: そのボットで、その `connectorId` を定義の id に持つ足したもの（7.4 で作ったもの）。
- 状態ごとの扱い:

| 状態                                                         | 扱い                                                                                                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| succeeded、failed、interrupted、rejected、expired、cancelled | 履歴として写す。token は持たない                                                                                                                       |
| executing                                                    | interrupted にして写す（今の `recover` と同じ）                                                                                                        |
| pending、approved                                            | `hub.imports.pendingCall`（G2）で基盤の記録を作り、token を台帳に入れる。`ttlMs` は `expiresAt - createdAt`。期限がもう過ぎていれば expired にして写す |

- G2 が断ったら（足したものが無い、アカウントがもう割り当てられていない）、`dropped` にし、`reason` に「載せ替えのときに引き継げませんでした」と理由を、`finishedAt` に時刻を書く。人が決めたように見せないため、`decision` は持たない。`dropped` は台帳の閉じた状態の 1 つとして `dsh_bot_approvals` に足す（domain の版を 2 に上げ、版 1 の記録を読めるままにする）。結果は今と同じく Main の notice で伝わり、トレイと `connector_pending_list` では他の閉じた状態と同じく扱う。

### 7.8 受け箱と届け方

- `dsh_bot_connectors.settings` の `events` を、`dsh_bot_events.deliveries` の `[botId, entryId]` に写す。足したものが無いもの（7.4 で作らなかったもの）は写さない。
- `dsh_bot_connector_events.events` のうち `state` が new か notified のものを、`dsh_bot_events.events` に写す（`seq` は無し）。acked は写さない。
  - 今の送信元ポリシーで見せていなかったもの（`visibility.ts` で隠していたもの）は写さない。
- `cursors` は写さない。新しい poll は「今から」始める。
  - 理由 1: カーソルの形はコネクターが決めるもので、キーも違う（今は アカウント × コネクター、基盤は 足したもの × アカウント）。写すには、ほかのプラグインが基盤のストリームの中身を書ける口が要る。基盤の層の分け方に合わない。
  - 理由 2: 既定のコネクターはカーソルが無いと「今」から始める（メールは `cursorOf(undefined)` で受信箱の今の位置を返し、イベントを出さない）。古いメールが一度に届くことはない。
  - 理由 3: 失うのは、古い行が止まってから新しい poll が最初に走るまで（アップグレードの再起動のあいだ）に来たものだけ。まだ読んでいないイベントは受け箱に写すので、ボットが見ていないものは消えない。
  - そのあいだのことを伝えるため、写したストリームごとに gap のイベントを 1 つ足す（「載せ替えのあいだに来たイベントは届いていないかもしれません」）。

### 7.9 人に見えること

- アップグレードして起動すると、そのあとは次のように見える。
  - DSH の設定に「コネクター」が出る。全体に、今までボットか Workspace で使っていたコネクターと MCP が並ぶ（全体ではオフ）。
  - ボットのページと Workspace のページでは、今までと同じものがオンで、同じアカウント、設定値、権限になっている。
- ボットのツールの名前、アカウント、承認待ちは変わらない。
- bot-core の全体の設定に「移行」欄を足し、`marker` ができるまでは待っているもの、できたあとは数と `skipped` の理由を出す。バッジと起動時の通知は `waiting` があるあいだだけ出す。`skipped` は確定した結果で人が直すものではないため、欄の中だけに出す。次の版で古い保存を消すときに、この欄も消す。
- 移行の結果の内訳（何をいくつ、何を写さなかったか）はログにも出す。ボットの Main には何も送らない（ボットが判断することではないため）。
- Google の OAuth のクライアントを自分で設定していた人は、新しいリダイレクト URI `<origin>/connector-hub/oauth/callback` を Google Cloud の設定に足す必要がある。足すまでは新しいサインインと「もう一度サインイン」ができない。今のアカウントの更新（refresh token）はそのまま動く。「移行」欄とアカウントのページの両方に出す（R1）。

### 7.10 移さないもの（はっきり書く）

- 全部の使い手でオフにしていたコネクターの設定値と権限。
- 消えたボット、消えた Workspace の記録。
- イベントのカーソルと、既読のイベント。
- 送信元の聞いている途中のものと、止めていたイベント。
- Proton の削除待ち（`removals`）。
- MCP の `carried`。
- プロファイルの古い行の上書き（8.3）。

### 7.11 2 回目の起動

- `marker` があれば何もしない。古い domain は開かない。
- `marker` が無ければ、`done` と `skipped` の step を飛ばし、`waiting` と未着手のものだけをやり直す。取り込みの結果が「もうある」のときの扱いは 7.5 と 7.6 に書いたとおりで、2 回走っても結果は同じになる。

### 7.12 古い保存

- 古い domain と credential の記録は消さず、この版では読むだけにする。書くコードは残さない（古い domain を開くのは移行だけ）。
- 次の版（10 章の Q2）で、古い domain を消し、`bot-core/connection-*`、`bot-core/oauth-client-*`、`bot-core/credential-*`、`bot-core/secret-*` の credential の記録を消し、`host/migration/` と「移行」欄を消す。

## 8. 同梱とアップグレード

### 8.1 package.json

`packages/dsh-bots/package.json`:

- `dependencies` に `@loutres/dsh-connectors` と `@loutres/dsh-connectors-default` を版の範囲（`^0.2.0`）で足す。
- 移した行だけが使う依存を消す。候補は `@googleapis/calendar`、`@googleapis/drive`、`@googleapis/gmail`、`@googleapis/sheets`、`google-auth-library`、`imapflow`、`nodemailer`、`openpgp`、`postal-mime`、`@grpc/grpc-js`、`@grpc/proto-loader`。残る行で使っていないことを grep で確かめてから消す。
- `exports` から `./connector-google*`、`./connector-mcp*`、`./connector-outline*`、`./connector-proton*`、`./connector-redmine*`、`./mail`、`./mail/imap` を消す。
- `description` と `keywords` を直す（Google などは既定のコネクターから来る、と書く）。

`packages/dsh-bot-core/package.json`:

- `dependencies` に `@loutres/dsh-connectors` と `@loutres/dsh-connectors-default`（どちらも `^0.2.0`）を足し、`cordis.patch.yml` に `connector-hub` の行を足す（既定のコネクターの bundle と同じやり方）。bot-core は基盤の `service` と `client` を実行時に使い、bot-core だけを入れた人にも基盤が要るため。既定のコネクターは、移行（G13）が `./mail-service` の実行時の口 `connectorDefaultMailOf` を使うのに要る。ビルドは `@loutres/*` を external のままにするので、`dependencies` に入れる。bot-core の patch には既定のコネクターの行を入れない（dsh-bots が入れる）。
- `dsh.client.inject` に `@loutres/dsh-connectors` を足す。
- `exports` から `./mcp` を消す。`./connectors` は残す。
- 移行の G13 は `@loutres/dsh-connectors-default/mail-service` の型と実行時の口を使う（依存は 846 のとおり）。行の inject に `connectorDefaultMail` を書く部分は、そのサービスがあるときだけ動く子の context にする（送信元ポリシーが無い人は既定のコネクターのメールの行が無くても移行が終わる）。

### 8.2 cordis.patch.yml の行

`packages/dsh-bots/cordis.patch.yml` は次の順にする。

| id                                                                                                                                               | name                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `connector-hub`                                                                                                                                  | `@loutres/dsh-connectors`                          |
| `connector-default`                                                                                                                              | `@loutres/dsh-connectors-default`                  |
| `connector-mail`                                                                                                                                 | `@loutres/dsh-connectors-default/mail`             |
| `connector-google`                                                                                                                               | `@loutres/dsh-connectors-default/google`           |
| `connector-outline-provider`                                                                                                                     | `@loutres/dsh-connectors-default/outline-provider` |
| `connector-redmine-provider`                                                                                                                     | `@loutres/dsh-connectors-default/redmine-provider` |
| `connector-proton-provider`                                                                                                                      | `@loutres/dsh-connectors-default/proton-provider`  |
| `connector-gmail`                                                                                                                                | `@loutres/dsh-connectors-default/gmail`            |
| `connector-gcal`                                                                                                                                 | `@loutres/dsh-connectors-default/gcal`             |
| `connector-gdrive`                                                                                                                               | `@loutres/dsh-connectors-default/gdrive`           |
| `connector-outline`                                                                                                                              | `@loutres/dsh-connectors-default/outline`          |
| `connector-redmine`                                                                                                                              | `@loutres/dsh-connectors-default/redmine`          |
| `connector-proton`                                                                                                                               | `@loutres/dsh-connectors-default/proton`           |
| `bot-ui`                                                                                                                                         | `@loutres/dsh-bots`                                |
| `bot-core`                                                                                                                                       | `@loutres/dsh-bot-core`                            |
| `bot-vm`、`bot-discord`、`bot-connector-desktop`、`bot-web`、`bot-connector-browser`、`bot-vault-1password`、`bot-vault-bitwarden`、`bot-matrix` | 今のまま                                           |

- 消す行: `bot-connector-google`、`bot-connector-proton`、`bot-connector-outline`、`bot-connector-redmine`、`bot-connector-mcp`。
- 基盤と既定のコネクターの行の id と name は、`dsh-connectors-default/cordis.patch.yml` と同じにする。`test/packages-bundle.test.ts` で、両方の patch の行が一致することを確かめる（基盤の版を上げて行が増えたら、このテストが落ちる）。
- デスクトップとブラウザの行の id は `bot-connector-desktop`、`bot-connector-browser` のまま（設定の名前空間を変えないため）。コネクターの id は `desktop`、`browser` のまま。

### 8.3 プロファイルの古い行の上書き

人のプロファイルの `cordis.patch.yml` に、消した行（`bot-connector-google` など）を名指しする上書きがあると、DSH は「当てはまる行が無い」と警告して飛ばす。失うものは次のとおり。

- `bot-connector-google` の `config`（`development.googleOrigin`、`drive.maxDownloadBytes`、`drive.maxUploadBytes`）。新しい行 `connector-google`、`connector-gmail`、`connector-gcal`、`connector-gdrive` は同じ形の `config` を持つが、値は写らず既定値になる。
- `bot-connector-outline`、`bot-connector-redmine` の `config`（アップロードとダウンロードの上限など）。新しい `connector-outline`、`connector-redmine` の `config` は既定値になる。
- 消した行の `disabled: true`。新しい行は有効になる。コネクターは足したものが無ければツールを出さないので、多くの行は有効になっても何も変わらない。ただし `connector-proton-provider` は起動すると Proton Mail Bridge を準備する（初めてなら Bridge をダウンロードする）。Proton の行を止めていた人には、これが目に見える違いになる（10 章の Q5）。
- `bot-connector-mcp` の上書き（`config` は無い）。

上書きはプロファイルに残り、DSH が毎回警告を出す。リリースノートに「古い行の上書きは消してよい。必要なら新しい行に書き直す」と書く。

### 8.4 契約の版の確かめ

- bot-core の行は、読み込むときに `semver.satisfies(hub.contract, "^0.4.0")` を確かめる。合わなければ、`connector-hub の契約 <版> は bot-core が求める ^0.4.0 に合いません` と出して、行を止める（`apply` で例外を投げる）。古い版で動かそうとはしない。
- デスクトップとブラウザの行も同じ確かめをする。
- 範囲は `packages/dsh-bot-core/src/target-contract.ts` の定数 1 か所に置き、`package.json` の範囲と同じであることをテストで確かめる。

### 8.5 先に基盤を入れていた人

- DSH は 1 つの id に 1 行しか持たないので、`@loutres/dsh-connectors-default` を先に入れていた人が dsh-bots を入れても、基盤と既定のコネクターの行は 1 つずつになる。
- 2 つの bundle が別の版の基盤を持ち込んだとき、どちらの行が読み込まれるかは確かめていない（基盤の設計 11 章も同じ）。B9 で、版の違う 2 つの bundle を入れた DSH を agent-lab の VM に立てて確かめる。どちらが読まれても、版が合わなければ 8.4 で止まり、理由が出る。
- 基盤ですでに足していたものとの重なりは 7.4 の最後に書いた。

### 8.6 基盤を出す前の開発

- 基盤は `6121434` から型の宣言（`lib/*.d.ts`、`types` の条件つき export）を出す。dsh-bots の `tsconfig.json` の paths で基盤の `src` を指す必要は無い。node_modules の `@loutres/dsh-connectors` の `lib` を読む。
- 出す前は、worktree ごとに `pnpm link-platform`（`scripts/link-platform.mjs`）で隣の checkout をつなぐ。pnpm 12.9.0 の `pnpm link` は、依存をすでに宣言している `package.json` には触れず、root の `pnpm-workspace.yaml` に `overrides`（`link:`）と `pnpm-lock.yaml` にリンクの解決を書く（確かめた）。スクリプトはリンクのあとにこの 2 つを元に戻し、`pnpm run` の前の install の確認を止める `.pnpmfile.mjs` を置く。`pnpm unlink-platform` でリンクと `.pnpmfile.mjs` を消す。手順は `CONTRIBUTING.md` に書く。リンクのための変更はコミットしない。`test/packages.test.ts` に「コミットした manifest と `pnpm-workspace.yaml` に `link:` が無い」検査を足す。
- 手元の DSH で試すときは、両方のリポジトリを `link-profile` で同じプロファイルに入れる（基盤の設計 2.1）。
- `vitest.config.ts` の alias は bot-core と dsh-bots のものだけのまま。基盤は build 済みの `lib` を読む。基盤を変えたら、基盤の側で `pnpm build` してから dsh-bots のテストを回す。
- CI は、基盤の範囲の版が npm に出るまで dsh-bots の `main` では回らない。そのため、基盤を先に出す。

### 8.7 出す順

1. dsh-connectors で G1〜G13 を入れ、`CONTRACT_VERSION` を `0.2.0` にして、`@loutres/dsh-connectors@0.2.0` と `@loutres/dsh-connectors-default@0.2.0` を出す。
2. dsh-bots で載せ替え、移行を入れて、`@loutres/dsh-bot-core@0.8.0` と `@loutres/dsh-bots@0.8.0` を出す。`scripts/release/registry.mjs` の検査に、`dependencies` の基盤の範囲が npm にあることを足す（基盤の設計 11 章）。
3. 次の版（0.9.0）で古い保存と移行のコードを消す。

## 9. 作業の分け方

### 9.1 基盤（dsh-connectors）

| タスク | 中身                    | 触るファイル                                                                                                                                                                             | 前提                                    |
| ------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| P1     | G1、G3、G4、G11         | `contract/targets.ts`、`contract/hub.ts`（`TargetKindHandle`）、`host/kinds.ts`、`host/run.ts`、`host/pipeline.ts`、`host/readiness.ts`、`host/attachments.ts`、`host/workspace-kind.ts` | なし                                    |
| P2     | G2                      | `contract/imports.ts`、`host/entry-imports.ts`（か新しい `host/pending-imports.ts`）、`host/pending-calls.ts`、`host/hub.ts`                                                             | なし                                    |
| P3     | G5                      | `contract/definition.ts`（`ConnectorStatus`）、新しい `contract/panels.ts`、新しい `host/panels.ts`、`host/hub.ts`、`contract/hub.ts`                                                    | P2 のあと（`host/hub.ts` が重なる）     |
| P4     | G7、G8、G12             | `contract/hub.ts`（`CatalogItem`、`ResolvedEntry`）、`contract/inquiries.ts`、`host/connectors.ts`、`host/entries.ts`、`host/inquiries/service.ts`                                       | P3 のあと（`contract/hub.ts` が重なる） |
| P5     | G9、G10                 | `client/slot-contract.ts`、`client/pages/EntryDetail.tsx`、`client/index.tsx`、`client/accounts/AccountsPage.tsx`                                                                        | なし                                    |
| P6     | G6                      | `shared/mcp-server.ts`、`host/mcp/provider.ts`、`mcp/definition.ts`、`client/mcp/`                                                                                                       | なし                                    |
| P7     | G13                     | `packages/dsh-connectors-default/src/modules/mail-service.ts`（新しい）、`package.json`                                                                                                  | なし                                    |
| P8     | 版を `0.2.0` にし、出す | `contract/hub.ts`、両方の `package.json`、`CHANGELOG`                                                                                                                                    | P1〜P7                                  |

- 並べてよいもの: P1、P2、P5、P6、P7 は同時に進められる。P2 → P3 → P4 は同じ人か順番に（`host/hub.ts` と `contract/hub.ts` が重なる）。
- 確かめること（どのタスクも）: dsh-connectors の `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test`。足した規則ごとに、偽のコネクターと偽の使い手の種類だけを使うテスト（基盤の設計 13 章の 2）。P1 は「`main` のセッションが `working` のコネクターを呼べ、`bot` の区別のセッションは呼べない」、P2 は「取り込んだ token で `runApproved` が動き、別の種類の token は断る」、P3 は「無効の足したもののパネルは出ない」をテストに書く。

### 9.2 dsh-bots

| タスク | 中身                                                                                                                                      | 触るファイル                                                                                                                                                                                                                                                                                                                    | 前提                                         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| B0     | 依存、patch の行、`pnpm link` の手順、契約の版の確かめ、`tsconfig.json` と `vitest.config.ts` の掃除                                      | 両方の `package.json`、両方の `cordis.patch.yml`、`tsconfig.json`、`vitest.config.ts`、`test/packages*.test.ts`、`core/src/target-contract.ts`                                                                                                                                                                                  | P8（手元では P1〜P7 を link して始めてよい） |
| B1     | 使い手の種類、能力、`admit`、`escalate`、区別、surface、作成時のオプション。`index.ts` のコネクターの部分を `host/*/wiring.ts` に切り出す | `core/src/host/target/`、`core/src/capabilities-contract.ts`、`core/src/plugins/connectors.ts`、`core/src/internal.ts`、`core/src/contract.ts`、`core/src/service.ts`、`core/src/index.ts`、`core/src/host/registry.ts`、`core/src/host/environment-spec/`                                                                      | B0                                           |
| B2     | 台帳と broker、`connector_pending_*`                                                                                                      | `core/src/host/approvals/`、`core/src/shared/approvals.ts`、`core/src/host/remote.ts`（`BotConnectorActionsRemoteService`）                                                                                                                                                                                                     | B1                                           |
| B3     | イベントの受け箱、購読、届け方、heartbeat の待ち                                                                                          | `core/src/host/inbox/`、`core/src/shared/inbox.ts`、`core/src/host/settings/areas/connectors.ts`                                                                                                                                                                                                                                | B1                                           |
| B4     | 問い合わせ（チャンネルの契約、bot-core の配り方、Discord、Matrix、Web）                                                                   | `core/src/channel-contract.ts`、`core/src/host/channels/`、`core/src/host/inquiries/`、`core/src/shared/inquiries.ts`、`core/src/client/inquiries/`、`core/src/client/approvals/ActionsPanel.tsx`、`bots/src/discord/`、`bots/src/matrix/`                                                                                      | B1                                           |
| B5     | 画面（ボットの設定、全体の設定、オンボーディング、パネル、保管庫の一覧、system prompt）                                                   | `core/src/client/settings/`、`core/src/client/global-settings/`、`core/src/client/onboarding/`、`core/src/client/connector-panels/`、`core/src/client/shell*`、`core/src/client/wiring/`、`core/src/client/index.tsx`、`core/src/host/prompt/facts.ts`、`core/src/host/vaults/panel.ts`、`core/src/connector-panel-contract.ts` | B1                                           |
| B6     | デスクトップとブラウザの載せ替え、移した行の削除                                                                                          | `bots/src/connector-desktop/`、`bots/src/connector-browser/`、`bots/src/connector-{google,outline,redmine,proton,mcp}/`、`bots/src/mail/`、`bots/rows/`、`bots/scripts/`、`bots/test/` の該当、`dev/`                                                                                                                           | B1                                           |
| B7     | 移行                                                                                                                                      | `core/src/host/migration/`、`core/src/client/global-settings/`（「移行」欄だけ）                                                                                                                                                                                                                                                | B2、B3、B5                                   |
| B8     | 古いコードの掃除と文書                                                                                                                    | `core/src/host/{connections,connectors,events,senders,workspace-connectors}/` の残り、`core/src/mcp/`、`core/src/shared/` の古い型、`core/test/` の消すもの、README、CONTRIBUTING、`docs/specs/` の冒頭                                                                                                                         | B2〜B7                                       |
| B9     | 実際の DSH での確かめ                                                                                                                     | agent-lab の VM に 0.7.1 の DSH とデータを用意し、アップグレードして 7.9 のとおりに見えるか確かめる                                                                                                                                                                                                                             | B8                                           |

- 順番: B0 → B1 → （B2、B3、B4、B6 を同時に） → B5 → B7 → B8 → B9。
- B1 が最初に `index.ts` からコネクターの部分を `host/target/wiring.ts`、`host/approvals/wiring.ts`、`host/inbox/wiring.ts` の空の入れ物に切り出し、ほかのタスクはその入れ物と自分のディレクトリだけを触る。`index.ts` は 5923 行あり、同時に触ると必ずぶつかる（R10）。
- B4 と B5 は `client/approvals/ActionsPanel.tsx` と `client/shell/face.ts` が重なりそうに見えるが、B4 は問い合わせのカードの部分、B5 はパネルの部分だけを触る。重なったら B5 を B4 のあとにする。
- B6 は `bots/` だけを触るので、B2〜B4 と重ならない。
- 確かめること（どのタスクも）: `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test`。加えて次のテスト。

| タスク | テスト                                                                                                                                                                                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B0     | `test/packages-bundle.test.ts`（基盤の行の一致）、`test/packages.test.ts`（`link:` が無い）、契約の版が合わないと行が止まる                                                                                                                                                                  |
| B1     | `target-sessions.test.ts`（Main でカレンダー、サブエージェントでデスクトップだけ）、`target-capabilities.test.ts`（宣言していない能力は例外）、`target-surface.test.ts`、`target-creation.test.ts`、`environment-spec.test.ts`（下限より下げられない）、ボットを読み終える前に登録しないこと |
| B2     | `approvals-broker.test.ts`（待ちのあいだに決まる、待ちを過ぎて pending、二重の呼び出しで token を捨てる、取り消しと期限で withdraw、承認後に ready を待つ、再起動で interrupted）、`approvals.test.ts`                                                                                       |
| B3     | `inbox.test.ts`（deliver のあとに止まっても読み直す、gap、届け方の初めの値、`off` で購読をやめる）、`heartbeat.test.ts`                                                                                                                                                                      |
| B4     | `channels-hub.test.ts`、`bots/test/discord/inquiries.test.ts`、`bots/test/matrix/bridge.test.ts`（問い合わせのカード）、答えてよい人の検査                                                                                                                                                   |
| B5     | `settings-screen.test.ts`、`global-ui.test.ts`、`onboarding.test.ts`、`connector-panels.test.ts`、`vaults-connector.test.ts`                                                                                                                                                                 |
| B6     | `bots/test/connector-desktop/`、`bots/test/connector-browser/`、`test/packages-pack.test.ts`                                                                                                                                                                                                 |
| B7     | `migration-*.test.ts`: 7.4〜7.8 の表ごと、途中で止めて続きから、2 回目の起動で何もしない、基盤を先に使っていた人、プロバイダーが来ない間の `waiting`                                                                                                                                         |
| B9     | 7.9 の見え方、承認待ちが残る、ツールの名前が変わらない、Proton のアカウントが動く、Google のリダイレクト URI の案内が出る                                                                                                                                                                    |

## 10. リスクと決めてほしいこと

### 10.1 リスク

**R1 OAuth の callback の path が変わる**

- 今は `/bot-core/oauth/callback`、基盤は `/connector-hub/oauth/callback`。自分で設定した Google の OAuth のクライアントには古い URI しか登録されていないので、新しいサインインが `redirect_uri_mismatch` になる。
- MCP の動的登録のクライアント（`registered`）は、古い URI で登録されている。
- refresh token での更新は、どちらも今までどおり動く。
- 勧める対応: 古い path を基盤に足すことはしない（互換のための部品になる）。7.9 のとおり「移行」欄とアカウントのページで新しい URI を案内する。動的登録のクライアントは Q3 で決める。

**R2 移した行と古い行が同時に動く**

- アップグレードの途中で古い `bot-connector-proton` と新しい `connector-proton-provider` が同時に動くと、Bridge のロックを取り合う。
- 古い行は patch から消えるので、同じ版の dsh-bots では同時に動かない。ただし、プロファイルに古い行を `insert` で書いている人がいると動きうる。B9 で確かめ、リリースノートに書く。

**R3 版の違う基盤が 2 つ入ったとき**: 8.5。B9 で確かめる。

**R4 ボットの一覧が一時的に空になると、置き場所が消える**

- 基盤は、`list()` から消えた使い手の置き場所と上書きを消す。bot-core がボットを読み終える前に登録したり、読み込みに失敗して空の一覧を返したりすると、全部のボットの設定が消える。
- 勧める対応: 登録はボットを読み終えたあとだけにする。読み込みに失敗したら登録しない。B1 のテストに入れる。

**R5 アップグレードのあいだのイベント**: 7.8 のとおり、再起動のあいだのものは届かないかもしれない。gap のイベントで知らせる。

**R6 秘密が 2 か所にある**: この版では、同じ refresh token や鍵が `bot-core/*` と `connector-hub/*` の両方の credential の記録にある。次の版で古い方を消す（7.12）。古い方は誰も読まないので、漏れる経路は増えない。

**R7 スペックを下げることと、デスクトップをオンにすることが同時に起きる**

- 今はどちらも 1 つの保存の列（`host/save-queue.ts`）で順に検査している。新しい形では、オンにする検査は基盤の列、スペックの検査は bot-core の列になり、同時に起きると両方が通りうる。
- 勧める対応: スペックを保存したあとに、有効な足したものの下限を満たしているかをもう一度確かめ、満たしていなければ準備状態を `admission` の理由で止める（基盤が `admit` を呼び直すように `handle.changed()` を呼ぶ）。間違った状態で VM が動き続けることは無い。

**R8 実行中の承認**: アップグレードのときに実行中だったものは interrupted になる（今の再起動と同じ）。

**R9 止めていた送信元のメール**: 7.6。聞いている途中の送信元のメールは届かないままになる。数を「移行」欄に出す。

**R10 `index.ts` での衝突**: 9.2 のとおり、B1 で最初に切り出す。

**R11 Matrix の問い合わせは新しい機能**: 今は Matrix が問い合わせを断っている。B4 の作業が増える。

**R12 デスクトップのパネルは G5 が要る**: G5 が入るまで、デスクトップの画面を開けない。P3 を P8 に必ず含める。

**R13 snapshot は保管庫の見張りを通る前に基盤に保存される**

- 今の broker は、snapshot を保管庫の見張り（`shield`）に通してから台帳に置いている。基盤は、snapshot を取って `pending_calls` に保存してから `broker.submit` を呼ぶ。見張りを通っていない snapshot（たとえば、ログインの値が混ざった画面の読み取り）が基盤の保存に残る。
- bot-core は、台帳に置くものと人やモデルに見せるものは見張りに通す。基盤の保存にある snapshot は、承認のあとの実行（`trigger.snapshot`）にしか使われない。
- 勧める対応: この版では受け入れる。基盤の保存は Host のローカルの storage で、bot-core の台帳と同じ場所にある。気になるなら、基盤に「snapshot を保存する前に使い手の種類が変える口」（`TargetKind.redact?(snapshot)`）を足す（Q9）。

### 10.2 決めてほしいこと

**Q1 承認待ちを移すか**

- 案 A: G2 を基盤に足し、pending と approved を token つきで引き継ぐ（基盤の設計 10 章のとおり）。
- 案 B: 移行のときに全部を cancelled にし、Main に「もう一度頼んでください」と伝える。基盤には何も足さない。
- 勧める答え: 案 A。承認待ちは最長 30 日あり、人がすでに決めた approved を失うのはよくない。G2 は 1 つのメソッドで済む。

**Q2 古い保存をいつ消すか**

- 勧める答え: 次の minor（0.9.0）。0.8.x のあいだは戻せるようにし、0.9.0 で古い domain、credential の記録、`host/migration/` を一度に消す。

**Q3 MCP の動的登録のクライアント**

- 古い URI で登録したクライアントでは、もう一度サインインができない。
- 案 A: 取り込む（refresh は動く）。もう一度サインインが要るときは、基盤のアカウントのページに「クライアントを登録し直す」を足し、人が押す。
- 案 B: 取り込まず、MCP の OAuth のアカウントは全部もう一度サインインしてもらう。
- 勧める答え: 案 A。基盤に「登録したクライアントを忘れる」操作を足す（P6 に入れる）。

**Q4 イベントのカーソル**: この文書は「今から始める」と決めた（7.8）。カーソルを写したい場合は、基盤に「足したもの × アカウントの最初のカーソル」を取り込む口が要る。勧める答え: 写さない。

**Q5 プロファイルの古い行の `disabled` と `config`**

- 案 A: 失う（8.3）。リリースノートで知らせる。
- 案 B: 今ある `bots/src/ui/profile/upgrade.ts`（古い行の名前を書き換える仕組み）を使い、1 回だけ `disabled` と `config` を新しい行の id に写す。
- 勧める答え: 案 B を `disabled` だけに使う（Proton の行を止めていた人に Bridge が動き出すのを防ぐため）。`config` は開発用の値と上限なので写さない。この写し方も移行のコードとして 0.9.0 で消す。

**Q6 デスクトップの VM スペックの下限**

- 今はどのコネクターも下限を宣言していない。決まっているのは「`admit` で下限を見る」ことだけ。
- 勧める答え: デスクトップに `memoryMiB: 4096` と `cpus: 2` を宣言する（VM のデスクトップが動く目安。値は B6 で今の VM の既定値と比べて決める）。

**Q7 Proton の削除待ち（`removals`）**

- 勧める答え: 写さない。数を「移行」欄に出し、残った Bridge のアカウントは人が Bridge から消す。件数は普通 0 で、`imports` に口を足すほどではない。

**Q8 ボットの設定の「コネクター」欄のバッジ**

- 勧める答え: 外す（6.2）。基盤のページに同じ状態が出る。

**Q9 基盤の保存に残る snapshot（R13）**

- 案 A: この版では受け入れる。
- 案 B: 基盤に `TargetKind.redact?(snapshot): Promise<ConnectorJson>` を足し、保存の前に使い手の種類が値を伏せられるようにする。
- 勧める答え: 案 A。今の bot-core は、ログインを使うツール（`vault: true`）に snapshot を許さない（`host/connectors/catalog.ts`）。基盤の登録の検査にこの規則は無いので、ログインを使うツールを持つデスクトップとブラウザに「`bot.vault` を要るツールは snapshot を持たない」ことを確かめるテストを置く（B6）。ほかのプラグインがこの規則を破るツールを足すようになったら、案 B を入れる。

**Q10 bot-core にも基盤の依存と行を足すか（8.1）**

- 案 A: 足す。bot-core だけを入れた人にも基盤が入る。行の id は同じなので、dsh-bots と一緒に入れても 1 つになる。
- 案 B: 足さない。bot-core を単独で入れることは想定せず、dsh-bots だけが基盤を連れてくる。bot-core の行は `connectorHub` を inject し、基盤が無ければ止まる。
- 勧める答え: 案 A。bot-core は npm に単独で出しており、今も dsh-bots が bot-core を連れてくるのと同じ形になる。
