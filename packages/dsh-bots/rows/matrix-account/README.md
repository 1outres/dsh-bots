# @loutres/dsh-bots/matrix-account

A row of `@loutres/dsh-bots` (row id `bot-matrix-account`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/matrix-account/`, `test/` means `test/matrix-account/`, and the files it ships (`locale/`, `icon.svg`) are in `rows/matrix-account/`.

Signs a bot in to **any Matrix account**, on matrix.org or another homeserver, with a password or an access token. The bot talks at one home: a direct chat with its owner, or a room. Messages there reach the bot's Main session; its replies, files, questions, approvals, connector actions and credential incident reports come back there.

Use the `matrix` row instead when you run the homeserver yourself: it registers as an application service and makes an account for each bot. A bot can use both.

## Setup

1. Make a Matrix account for the bot (for example in Element). Do not use the account you write from: the bot ignores what its own account writes.
2. In DSH: the bot's settings → **Channels** → **Matrix (account)**.
   - **Account**: its user id, such as `@my-bot:matrix.org`.
   - **Password**, or an **Access token** when the account has no password (an account made with single sign-on).
   - **Homeserver URL**: leave it empty to look it up from the server name (`.well-known`); enter it if that fails.
3. Pick the **Home** and the **Owners**, and turn the channel on.
   - **Direct chat**: the bot makes a new, unencrypted chat and invites the owner. Accept the invitation in your client.
   - **A room**: invite the account to the room first; the room then appears in the list. Encrypted rooms are left out.

## What it does with the account

- It reads and writes only at the home. Other rooms of the account are listed for the home's choices and otherwise left alone.
- It keeps the account's name and avatar unless you turn on sending the bot's own.
- With a password it signs in as the device `DSHBOTS_<bot id>` (named "dsh-bots") and keeps the access token in memory only: a restart signs in to the same device again. When the homeserver ends the session, it signs in again once; when it refuses the password, the channel stops and says so. The password and an entered access token are in DSH's credential store.
- One account serves one bot at a time.
- Turning the channel off or deleting the bot does not sign the device out: remove "dsh-bots" from the account's sessions in your Matrix client.

## Limits

- **No end-to-end encryption.** Element encrypts the direct chats and private rooms people make by default, so start from the chat the bot makes, or make a room with encryption off. If encryption is turned on at the home later, the bot no longer reads it.
- One home per bot, no threads.
- The homeserver needs Client-Server API v1.11 or newer (authenticated media).

Commands, reactions and cards work as in [the matrix row](../matrix/README.md#in-matrix).

## Development

The room side (sync, cards, files, records) is the `matrix` row's, taken from its `index.ts`; this row adds the sign-in (`src/host/sessions.ts`), the identity it gives the bridge (`src/host/identity.ts`) and the settings. Its records are in the storage domain `dsh_bot_matrix_account`.
