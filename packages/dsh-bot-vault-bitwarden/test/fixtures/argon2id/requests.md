# argon2id の HTTP 要求

`bw` CLI 2026.11.1 が送る値に合わせた。`deviceName` だけは CLI の代わりに `dsh-bots` を使う。

## 固定のヘッダー

| ヘッダー                   | 値                                |
| -------------------------- | --------------------------------- |
| `User-Agent`               | `Bitwarden_CLI/2026.11.1 (LINUX)` |
| `Bitwarden-Client-Name`    | `cli`                             |
| `Bitwarden-Client-Version` | `2026.11.1`                       |
| `Device-Type`              | `25` (LinuxCLI)                   |
| `Accept`                   | `application/json`                |

## 要求

### `POST /identity/connect/token`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
content-type: application/x-www-form-urlencoded; charset=utf-8
form fields: scope, client_id, deviceType, deviceIdentifier, deviceName, grant_type, client_secret
```

### `GET /api/accounts/profile`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/sync?excludeDomains=true`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/95894b10-736c-4308-94a1-9974e698b30e`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/fb7d5988-3e25-42a7-ba3c-ff4bb1f970a8`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

## 値

- `client_id`: `user.850eaf35-44f3-4437-9687-3b82545ffaa8`
- `client_secret`: 秘密のため書かない（`plaintext.json` にある）
- `deviceIdentifier`: `674823d8-2148-41f8-9beb-d769eb5e8b7f`（client_secret を鍵にした HMAC-SHA256 から作った UUID）
- `deviceName`: `dsh-bots`
- KDF: `{"algorithm":"argon2id","iterations":3,"memory":64,"parallelism":4}`
