# Bitwarden / Vaultwarden の fixture

`@loutres/dsh-bots/vault-bitwarden` の互換性テスト用に、本物の Vaultwarden と公式の `bw` CLI で作ったデータを置いている。値はすべてテスト用の作り物で、本物の秘密は含まない。

## VM とサーバー

| 項目             | 値                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| VM               | `lab-vaultwarden-6b1e`（agent-lab、IPv4 `10.231.0.96`）                                                                                              |
| URL              | `https://vault.lab.local`（`/etc/hosts` で `10.231.0.96` に向ける）                                                                                  |
| Vaultwarden      | 1.37.5（`vaultwarden/server:1.37.5`）                                                                                                                |
| リバースプロキシ | Caddy 2.10。`tls internal`（Caddy の内部 CA）                                                                                                        |
| CA 証明書        | このディレクトリの `vaultwarden-ca.pem`。VM では `/tmp/caddy-root.crt` にもある                                                                      |
| CA の指紋        | `SHA256 08:2D:AB:72:71:D6:83:BA:FC:77:A6:BF:6A:3C:89:BC:0E:C9:BA:30:C0:AC:7E:63:48:B6:04:74:B8:D3:A2:11`（CN=Caddy Local Authority - 2026 ECC Root） |
| Node             | v24.23.0（`/usr/local/lib/nodejs`）                                                                                                                  |
| bw CLI           | 2026.11.1（`@bitwarden/cli@2026.11.1`）                                                                                                              |
| web vault        | 2026.10.1（Vaultwarden が配るもの）                                                                                                                  |

VM はこの先の動作確認で使うため、消さずに残してある。

### TLS について

Caddy の内部 CA は、IP アドレスだけをサイトにすると SNI の無い接続で証明書を返せず、handshake が `internal error` で失敗した。そこでホスト名 `vault.lab.local` で公開している。つなぐ側は名前を解決し、CA を信頼する必要がある。

```sh
echo '10.231.0.96 vault.lab.local' | sudo tee -a /etc/hosts
NODE_EXTRA_CA_CERTS=<このディレクトリ>/vaultwarden-ca.pem node your-test.mjs
```

CA を取り直すときは、VM で Caddy のコンテナから写す。

```sh
docker cp vaultwarden-caddy-1:/data/caddy/pki/authorities/local/root.crt /tmp/vaultwarden-ca.pem
```

## アカウント

| ディレクトリ | メール              | マスターパスワード         | KDF                                                  |
| ------------ | ------------------- | -------------------------- | ---------------------------------------------------- |
| `pbkdf2/`    | `pbkdf2@lab.test`   | `pBKDF2-fixture-pass-7Kq!` | PBKDF2-SHA256、600000 回                             |
| `argon2id/`  | `argon2id@lab.test` | `aRGON2-fixture-pass-3Wz!` | Argon2id、memory 64 MiB、iterations 3、parallelism 4 |

どちらも個人 API キー（`user.<uuid>`）を持つ。`client_id`・`client_secret`・`deviceIdentifier` は各 `plaintext.json` の `account` にある。

## 項目

`pbkdf2` の項目は 14 個。

| キー（`plaintext.json`） | 種類           | 内容                                                                             |
| ------------------------ | -------------- | -------------------------------------------------------------------------------- |
| `loginBasic`             | ログイン       | ユーザー名・パスワード・https の URI 2 つ                                        |
| `totpRaw`                | ログイン       | TOTP が base32 の素のシード（`jbsw y3dp ehpk 3pxp`、小文字と空白入り）           |
| `totpOtpAuth`            | ログイン       | TOTP が `otpauth://totp/...?secret=...&algorithm=SHA256&digits=8&period=60`      |
| `totpSteam`              | ログイン       | TOTP が `steam://JBSWY3DPEHPK3PXP`                                               |
| `nonAscii`               | ログイン       | パスワードに非 ASCII と記号（``pä$$ wörd"`§``）                                  |
| `passkeyGuid`            | ログイン       | パスキー 1 つ。`credentialId` は GUID の形                                       |
| `passkeyB64`             | ログイン       | パスキー 1 つ。`credentialId` は `b64.` で始まる形                               |
| `reprompt`               | ログイン       | `reprompt` が 1（マスターパスワードの再確認つき）                                |
| `trashed`                | ログイン       | ゴミ箱へ移動済み（`deletedDate` あり）                                           |
| `note`                   | セキュアノート | 種類 2                                                                           |
| `card`                   | カード         | 種類 3                                                                           |
| `orgLogin`               | ログイン       | 組織 `Fixture Org` のコレクション `Fixture Collection` に置いた項目（TOTP つき） |
| `legacyLogin`            | ログイン       | 項目ごとのキー（`key`）が無い項目                                                |
| `legacyNote`             | セキュアノート | 項目ごとのキーが無い項目                                                         |

`argon2id` の項目は 2 個。`argon2Login`（ユーザー名・パスワード・URI）と `argon2Totp`（TOTP つき）。

## 保存しているファイル

各アカウントのディレクトリに、サーバーの生の応答をそのまま置いている。

| ファイル                  | 中身                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token.json`              | `POST /identity/connect/token`（`grant_type=client_credentials`、`scope=api`）の応答。`access_token` と `refresh_token` だけを `"redacted"` に置き換えた |
| `profile.json`            | `GET /api/accounts/profile` の応答                                                                                                                       |
| `sync.json`               | `GET /api/sync?excludeDomains=true` の応答                                                                                                               |
| `ciphers/<cipherId>.json` | 各項目の `GET /api/ciphers/<cipherId>` の応答                                                                                                            |
| `plaintext.json`          | テストが照合する平文（アカウント、API キー、端末 ID、各項目の復号した値、パスキーの各値、組織、項目キーの有無）                                          |
| `requests.md`             | 送った HTTP の要求。秘密の値は書いていない                                                                                                               |

`generate/` に生成スクリプトがある。`state.json`（VM の作業用。コミットしない）に、生成した ID と API キーを置く。

## 作り方

1. `generate/setup-vm.sh` を VM の root で実行する。docker、Node、`bw`、Vaultwarden、Caddy を入れ、CA をこのディレクトリへ写す。
2. 空のデータベースで `generate/run.sh` を実行する。次の順に動く。

| スクリプト             | 内容                                                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-register.mjs`      | `bw` には登録コマンドが無いため、`/identity/accounts/register/send-verification-email` と `/identity/accounts/register/finish` を直接呼んで 2 つのアカウントを作る（鍵の生成とラップも自分で行う） |
| `02-accounts.mjs`      | マスターパスワードでログインし、`POST /api/accounts/api-key` で個人 API キーを取る                                                                                                                 |
| `03-org.mjs`           | `POST /api/organizations` で組織とコレクションを作る（組織の鍵はユーザーの RSA 公開鍵で包む）                                                                                                      |
| `04-items.mjs`         | `bw` CLI で項目を作る（API キーでログイン → `bw unlock` → `bw create item`／`bw delete item`）                                                                                                     |
| `04b-legacy-items.mjs` | 項目ごとのキーが無い項目を `POST /api/ciphers` で作る                                                                                                                                              |
| `05-capture.mjs`       | 生の応答を取り、復号して `plaintext.json` と突き合わせ、`requests.md` を書く                                                                                                                       |

パスキーは `bw create item` の `login.fido2Credentials` でそのまま入った。Vaultwarden 1.37.5 は受け取り、`bw get item` でも読める。

### なぜ一部だけ API を直接呼ぶか

- アカウントの登録: `bw` に登録コマンドが無い。web vault でもよいが、CI のように繰り返せる形にするため、公式クライアントと同じ手順をスクリプトにした。
- 組織の作成: `bw` に組織を作るコマンドが無い。
- 項目ごとのキーが無い項目: `bw` 2026.11.1 は新しい項目すべてに項目キーを付ける。古いクライアントが作る形（`key` が null）を残すため、`POST /api/ciphers` を `key: null` で呼んだ。

## 再生成の手順

```sh
# VM の中
sudo bash generate/setup-vm.sh                 # 初回だけ
cd /srv/vaultwarden && sudo docker compose down -v && sudo rm -rf vw-data && sudo docker compose up -d
rm -rf ~/.config/'Bitwarden CLI' generate/state.json
NODE_EXTRA_CA_CERTS=/tmp/caddy-root.crt bash generate/run.sh
```

`run.sh` は空のデータベースを前提にする。同じメールのアカウントが残っていると登録に失敗する。

## 確かめたこと

### EncString の type

- 項目のフィールドはすべて **type 2**（AES-256-CBC + HMAC-SHA256）。名前、メモ、`login` の各値、`login.uris[].uri`、`login.uris[].uriChecksum`、TOTP、パスキーの各値、項目ごとのキー `key` が該当する。
- **type 4** は組織の鍵だけ。`profile.organizations[].key` と `profile.organizationsNew[].key` に出る（RSA-2048-OAEP-SHA1 で包んだ 64 バイトの組織キー）。
- type 0・1・6・7 などは出なかった。ユーザーキー（token の `Key`）と RSA 秘密鍵（token の `PrivateKey`）も type 2。

### sync.json に平文の値が無いこと

`sync.json` の文字列に、項目の名前・ユーザー名・パスワード・TOTP・メモが現れないことを確かめた（`05-capture.mjs` が検査する。不一致なら失敗する）。

平文で入っているのはメタデータだけ。アカウントのメール、項目の ID、作成日時と更新日時、`type`、`reprompt`、`deletedDate`、`favorite`、組織の ID と名前、コレクションの ID など。

### 応答の JSON の形

- **トークン（`/identity/connect/token`）は PascalCase**。キーは `AccountKeys`、`ForcePasswordReset`、`Kdf`、`KdfIterations`、`KdfMemory`、`KdfParallelism`、`Key`、`PrivateKey`、`UserDecryptionOptions`、`access_token`、`expires_in`、`refresh_token`、`scope`、`token_type`。`AccountKeys` の中は `Object`（PascalCase）と `publicKeyEncryptionKeyPair`（camelCase）が混ざる。
- **API（`/api/...`）は camelCase**。`profile.json`、`sync.json`、`ciphers/*.json` が該当する。
- `KdfMemory` と `KdfParallelism` は Argon2id のときだけ値が入る。PBKDF2 ではフィールドはあるが `null`。
- `profile.json` には古い形の `key` と `privateKey` のほかに、`accountKeys.publicKeyEncryptionKeyPair`（`publicKey` と `wrappedPrivateKey`）と `organizationsNew` が入る。
- `sync.json` には `userDecryption.masterPasswordUnlock`（`kdf`、`masterKeyEncryptedUserKey`）が入る。

### フィールドの位置

- 項目ごとのキーは cipher の直下の `key`。
- 削除済みの印は cipher の直下の `deletedDate`（ゴミ箱の項目だけ ISO 8601 の日時、それ以外は `null`）。
- 再確認の設定は cipher の直下の `reprompt`（1 で有効）。
- `login` には古い `uri`（1 つだけ）と新しい `uris[]` の両方が入る。`uris[]` の各要素には `uri` と `uriChecksum` がある。
- パスキーは `login.fido2Credentials[]`。各要素の `credentialId`、`keyType`、`keyAlgorithm`、`keyCurve`、`keyValue`、`rpId`、`rpName`、`userHandle`、`userName`、`counter`、`discoverable` は**それぞれ別の EncString**。`creationDate` だけが平文。
- `credentialId` は GUID の形でも `b64.` で始まる形でも、暗号化してから復号すると元の文字列に戻る。

### 鍵の導出で分かったこと

実装で踏みやすい点を残す。

- **masterPasswordHash** は `base64(PBKDF2-SHA256(password = マスターキー 32 バイト, salt = マスターパスワードの UTF-8, 1 回))`。master key の base64 に `server` を足す形ではない。この形は web vault 2026.10.1 と `bw` 2026.11.1 の両方が送る値と一致する。
- **マスターキーの伸長**は HKDF-Expand（SHA-256）だけ。`info` は `enc` と `mac`。HKDF-Extract は行わない。Node の `crypto.hkdfSync` は Extract から始めるため、そのまま使うと別の鍵になる。
- **Argon2id の salt** は小文字にして前後の空白を除いたメールの SHA-256。memory は MiB 単位で、Node の `crypto.argon2` は KiB を取るので 1024 倍する。
- **deviceIdentifier** は仕様どおり client_secret を鍵にした HMAC-SHA256（メッセージ `dsh-bots device identifier`）の先頭 16 バイトを UUID の形にしたものを使った。Vaultwarden はこの値を受け付けた（トークン要求が 200）。

### 公式 CLI が送る値

`bw` 2026.11.1 は次のヘッダーを送る（ログ付きのプロキシで観察した）。

- `User-Agent: Bitwarden_CLI/2026.11.1 (LINUX)`
- `Bitwarden-Client-Name: cli`
- `Bitwarden-Client-Version: 2026.11.1`
- `Device-Type: 25`（`DeviceType.LinuxCLI`）

`client_credentials` のトークン要求のフォームは `scope`、`client_id`、`deviceType`、`deviceIdentifier`、`deviceName`、`grant_type`、`client_secret`。パスワードのログインでは `client_secret` の代わりに `username` と `password` が入る。

### そのほか

- Vaultwarden 1.37.5 には古い `/identity/accounts/register` が無い（404 で web vault の HTML が返る）。登録は `send-verification-email` → `register/finish` の 2 段。
- `POST /api/ciphers` には `encryptedFor`（ユーザー ID）が要る。無いと 422。
- Vaultwarden は既定でログインの試行を制限する。fixture の VM では `LOGIN_RATELIMIT_MAX_BURST=200`、`LOGIN_RATELIMIT_SECONDS=1` にしてある。
- web vault からも 2 つのアカウントにログインできることを確かめた（`generate/browser/capture-login.mjs` で要求を観察できる。動かすには `npm install playwright-core` と chromium が要る）。
