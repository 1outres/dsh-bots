# @loutres/dsh-bots/vault-bitwarden

A row of `@loutres/dsh-bots` (row id `bot-vault-bitwarden`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/vault-bitwarden/`, `test/` means `test/vault-bitwarden/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/vault-bitwarden/`.

Host-only plugin (row id `bot-vault-bitwarden`) that registers **Bitwarden and Vaultwarden** as a password manager of the bots (`Bot.registerVaultProvider` of `@loutres/dsh-bot-core`, provider id `bitwarden`, docs/specs/bot-vaults.md §12). The owner connects a **personal API key** of a bot account in the dsh-bots settings → **Password managers**, then gives each bot logins (items) in its **Logins** settings; the browser and desktop connectors fill them without the model ever seeing a value.

Set it up with [docs/bitwarden.md](../../docs/bitwarden.md): a Bitwarden account for the bots only, its personal API key and master password in the settings.

- **Kinds**: passwords, one-time codes and passkeys (`["password", "otp", "passkey"]`), and the username (not a secret). Nothing is ever written to Bitwarden.
- **Setup**: `server` (url), `client_id` and `client_secret` (text and secret) of a personal API key (`user.<uuid>`), and `master_password` (secret). bot-core keeps the setup in DSH's credential store.
- **Items**: logins the account can see in its personal vault and in organization collections. Trashed items and items with a master password reprompt are not offered. The vault of a personal item is `personal` / `Personal`; a shared item names its organization.
- **Fields**: `username` (when the login has one), `password`, `totp` (when the login has a one-time password) and `passkey` (when its first passkey uses `public-key`, `ECDSA`, `P-256`).
- **Websites**: the login's URIs whose decrypted checksum matches the URI's SHA-256. A URI whose checksum is missing or does not match is dropped; the item stays.

## No CLI, no file

The plugin speaks the Bitwarden server API itself. It starts no process, writes no file and reads no `process.env` (design rules 103, 104 and 106), so no `bw` session key, encrypted vault or master password reaches a disk or another program. The only network module is `src/server/transport.ts` (design rule 107): `node:https` with Node's certificate check (including `NODE_EXTRA_CA_CERTS`), a 30-second timeout, a 32 MiB answer limit, no redirects and an `AbortSignal`.

| Request                              | Purpose                                                              |
| ------------------------------------ | -------------------------------------------------------------------- |
| `POST <identity>/connect/token`      | Log in with the personal API key (`client_credentials`, `scope=api`) |
| `GET <api>/accounts/profile`         | The email (for the key salt), the user key and the RSA private key   |
| `GET <api>/sync?excludeDomains=true` | The logins and the organizations                                     |
| `GET <api>/ciphers/<id>`             | One login, read again for every value                                |

`deviceIdentifier` is a UUID made from HMAC-SHA256(client secret, "dsh-bots device identifier"), so one API key always reports the same device. The access token is reused until 60 seconds before it expires.

## Keys and values

- **Master key**: PBKDF2-SHA256 (salt: the email trimmed and lowercased) or Argon2id (salt: SHA-256 of that email, memory in MiB). Only settings inside fixed ranges are accepted, so a bad server cannot make the Host work too hard.
- **Stretching**: HKDF-Expand-SHA256 with `enc` and `mac`; no HKDF-Extract.
- **Encrypted values**: type 2 (AES-256-CBC with HMAC-SHA256, checked with `timingSafeEqual` before decrypting) and type 4 (RSA-2048-OAEP-SHA1 for organization keys). Other types are refused, including type 0 and 1 (no MAC) and the new type 7.
- **Key chain**: master key → 64-byte user key → personal item; user key → RSA private key → organization key → organization item; an item's own `key` is opened with the key of its vault. Nothing below the master key is kept: every operation reads the profile and the cipher again, walks the chain and wipes every key at the end.
- **Session**: the master key (32 bytes), the client secret bytes, the access token and the key-derivation settings. The master password is wiped after `open`; the client secret and master key are wiped by `close`.
- **Values**: passwords and one-time password seeds stay bytes; the code is computed from bytes. `src/vault/metadata.ts` is the only module that turns decrypted bytes into text, and only for metadata (title, username, URI, passkey fields). No value is cached.

## One-time codes

The three forms Bitwarden accepts: a raw base32 seed (spaces and `=` ignored, either case), `otpauth://totp/...` (`secret`, `algorithm` SHA1/SHA256/SHA512, `digits` 1–10, `period` 1 or more; `hotp` is refused) and `steam://<base32>` (five letters of Steam's alphabet). Defaults are SHA1, six digits and thirty seconds.

## Passkeys

`login.fido2Credentials[0]` must be `public-key`, `ECDSA` and `P-256`. The private key is base64url PKCS#8 DER. The credential id is base64url after a `b64.` prefix, or the 16 raw bytes of a GUID. The signature counter is read but cannot be written back: the server's counter does not grow (docs/specs/bot-vaults.md §12.7).

## Limits

- A server can swap encrypted values that use the same key. For an item without its own key, a password's ciphertext could be moved to the username or the title and then shown as metadata. Trust only a server the owner chose (Bitwarden or their own Vaultwarden).
- Types 0, 1, 6 and 7 and a COSE user key are refused, so an account that only has the new key format cannot be used.
- An organization whose key cannot be opened (for example an account that uses a key connector) is not offered; its items are skipped.
- Node's `KeyObject` for the RSA private key and OpenSSL's internal copies cannot be wiped; the reference is dropped after each operation.

## Layout

| Path                  | What                                                                       |
| --------------------- | -------------------------------------------------------------------------- |
| `src/server/`         | URLs, the https transport, JSON reading, login and token, the API          |
| `src/crypto/`         | EncString parsing, AES-CBC + HMAC, RSA-OAEP, KDF, HKDF, the password check |
| `src/vault/`          | Shapes, metadata text, URI checksums, the keyring, items and values        |
| `src/otp/`            | base32, otpauth and Steam parsing, HOTP and TOTP on bytes                  |
| `src/session.ts`      | One account's `VaultSession`                                               |
| `src/session-keys.ts` | The master key and client secret, wiped together                           |
| `src/provider.ts`     | The `BotVaultProvider`                                                     |
| `src/index.ts`        | Wiring: the registration                                                   |

Tests use the fixture in `test/fixtures/` (made with a real Vaultwarden and the official `bw` CLI, PBKDF2 and Argon2id) and a fake transport; they never reach a server.
