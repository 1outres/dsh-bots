# pbkdf2 の HTTP 要求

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

### `GET /api/ciphers/0633c228-c4c4-440c-8409-8920a5c0fd07`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/74f46337-22d6-4382-94e9-3099e7903783`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/e01d5330-f035-4f2f-ae0b-19353afbdca0`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/c235b81f-ce26-42a4-8fa7-44f0fa1f616f`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/ce505739-0cb3-463b-bf6e-5ef1a84002cf`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/4fc5cb2c-607a-4a5f-9464-7363f2a5c791`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/f9b58d60-3c07-459c-9256-5a9e7f8938ae`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/c64873bf-0a55-42ad-bd05-4eb7eede9a27`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/f983609b-81b2-4d16-8515-727197c53149`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/66f478c7-a45c-4474-847c-1bb36281cde3`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/b5f2ed5e-9bea-4713-8f55-af2818a6a74a`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/40f0f513-78f2-4582-b422-a9046aab1b75`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/85baa8c4-ba8d-4997-9b59-8a8e5217c4cb`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

### `GET /api/ciphers/ad778169-4ea7-4a2c-90f0-f2b8f47c8fd9`

```
accept: application/json
user-agent: Bitwarden_CLI/2026.11.1 (LINUX)
bitwarden-client-name: cli
bitwarden-client-version: 2026.11.1
device-type: 25
authorization: <access token>
```

## 値

- `client_id`: `user.cf735800-63b3-4dc2-a91c-331c5f7b2992`
- `client_secret`: 秘密のため書かない（`plaintext.json` にある）
- `deviceIdentifier`: `c26548ec-b7dc-4252-a8a2-24fc8c8fe020`（client_secret を鍵にした HMAC-SHA256 から作った UUID）
- `deviceName`: `dsh-bots`
- KDF: `{"algorithm":"pbkdf2","iterations":600000}`
