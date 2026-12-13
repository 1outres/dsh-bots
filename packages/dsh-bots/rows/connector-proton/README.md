# @loutres/dsh-bots/connector-proton

A row of `@loutres/dsh-bots` (row id `bot-connector-proton`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-proton/`, `test/` means `test/connector-proton/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/connector-proton/`.

Gives the bots of DeepSeek Harness their owner's Proton Mail. Proton has no OAuth and no public API for other apps, so this plugin runs the official **Proton Mail Bridge** on the DSH Host and uses the IMAP and SMTP it serves. The design: [docs/specs/bot-mail-proton.md](../../docs/specs/bot-mail-proton.md) 3 and 5.

It adds:

- the connection provider `proton` (Proton Mail, a managed sign-in: bot-core keeps the accounts, Bridge keeps the Proton sessions),
- the connector `protonmail`: search, read, threads, attachments, saving a message as EML or HTML, folders and labels, drafts and the addresses it can send from (allowed); send, reply, forward, sending a saved draft, trash and deletes (they ask the owner first); new inbox mail as events,
- the sign-in screen of Proton (email and password, the human check, the two-step code, the mailbox password), drawn in bot-core's account settings.

## Requirements

- **A paid Proton plan.** Bridge refuses free accounts; the sign-in says so.
- **A Linux x86_64 Host** (Debian, Ubuntu, Fedora, Arch, WSL). Proton publishes no Bridge for Linux arm64; macOS and Windows are not supported.
- On the Host: `/lib64/ld-linux-x86-64.so.2`, **libsecret**, **glib** and **libfido2** (Debian and Ubuntu: `apt install libsecret-1-0 libglib2.0-0 libfido2-1`), and **pass**, **gpg** and **gpgconf** (`apt install pass gnupg`).
- **NixOS** needs nix-ld, with the libraries in its library path:

  ```nix
  programs.nix-ld.enable = true;
  programs.nix-ld.libraries = with pkgs; [ libsecret glib libfido2 ];
  ```

  DSH must run with `NIX_LD` and `NIX_LD_LIBRARY_PATH` set (nix-ld sets them for the user's session); the plugin passes them to Bridge.
- Two-step sign-in works with an **authenticator app (TOTP)**. An account that signs in only with a security key (FIDO2) cannot be used, because the key would have to be plugged into the Host. The TOTP step and the mailbox password step have been tested only against the fake Bridge, not yet with a real Proton account.

## Setup

1. Install `@loutres/dsh-bot-core` and `@loutres/dsh-bots`, and keep the row `bot-connector-proton` on.
2. Open the dsh-bots settings, **Accounts**: the Proton Mail group shows the preparation. The first start downloads Bridge (about 87 MB), checks it, checks the Host and prepares Bridge's own pass store. Then it says **ready**, or why it failed.
3. In a bot's settings, **Connectors** → **Accounts** → Proton Mail → **Add account**. Sign in with the bot's Proton account. If Proton asks for a human check, open the link, solve it in your browser and press **Continue**.
4. After the sign-in Bridge syncs the mailbox (about 30 seconds for a small account). Until it has finished, the tools and the events refuse with "still syncing".
5. Turn the Proton Mail connector on for the bot.

Use a Proton account made for the bot, or one you are ready to let the bot read. Sending and other outside actions wait for your approval, as with Gmail.

## How Bridge runs

- **Pinned and signed.** The plugin downloads `bridge_3.27.2_linux_update.tgz` from proton.me, checks its OpenPGP signature against Proton's Bridge key (fingerprint `D51E 64D3 E63E DC3E EF78 64CE E2C7 5D68 E623 4B07`, pinned in the code), checks the SHA-256 of the archive and of the `bridge` program inside it (both pinned), and installs only `bridge` into a 0700 directory. Bridge never updates itself: the plugin turns automatic updates off and never runs Bridge's launcher. A newer Bridge comes with a new release of this plugin (`node packages/dsh-bots/scripts/connector-proton/bump-bridge.mjs <version>` does the same checks and prints the new pins).
- **Isolated.** Bridge runs as `bridge --grpc --no-window --parent-pid <DSH's pid>` in its own home, with its own GnuPG home, pass store and XDG directories under the plugin's data directory (`<DSH home>/bot-connector-proton/proton-bridge/`; the plugin checks that each directory is 0700 and belongs to the Host user). Bridge, gpg and pass get no other environment than the absolute entries of DSH's `PATH`, nix-ld's two variables when they are set, and a `DBUS_SESSION_BUS_ADDRESS` that points at a socket that does not exist, so Bridge neither uses nor starts a desktop session bus. When the path of the socket would be too long, the socket goes to `$XDG_RUNTIME_DIR`; without it the plugin refuses to start. Bridge never gets the flags that log IMAP or SMTP traffic. Automatic updates, starting with the desktop and telemetry are turned off and read back. The plugin stops Bridge when a setting does not stay off, when Bridge does not use its own pass store, when it reports a vault without encryption, when it says it is another version, or when Proton requires a newer Bridge.
- **One Bridge per Host.** Every bot's Proton account signs in to the same Bridge. One sign-in runs at a time.
- **Supervised.** The plugin talks to Bridge over gRPC on a unix socket, pins the certificate Bridge writes for it and sends its token. It waits until Bridge has loaded its accounts before it reads them. When Bridge restarts itself it follows it; when Bridge stops, it starts it again a few times, then shows why it failed. It checks the SHA-256 of the installed `bridge` again before every start. It finds the running Bridge through the lock Bridge holds in its cache directory (`/proc/locks` and `/proc/<pid>/exe`): a Bridge it installed is quit before a new one starts and whenever the plugin stops (gRPC `Quit`, then SIGTERM, then SIGKILL); any other program holding the lock stops the plugin with its pid. When DSH stops, Bridge stops too.

## Threat model

- **The pass store is as strong as the Host user's file permissions.** Bridge keeps the Proton sessions and keys in an encrypted vault whose key is in a pass store with a GPG key without a passphrase, so that Bridge can start unattended. Anyone who can read the plugin's data directory as the Host user (or root) can open the vault and the mailbox. Protect the Host user like the mailbox itself.
- **Mail on the Host.** Bridge keeps a cache of the decrypted mail in the same directory. IMAP and SMTP listen on 127.0.0.1; other local users can reach them but need the Bridge password, which never leaves the plugin and Bridge.
- **Verified senders rest on Proton's headers.** A message counts as from a verified sender only when the headers Proton's servers stored say so (`X-Pm-Origin` and Proton's own `Authentication-Results`, counted in the raw message). That Proton removes forged copies of these headers from incoming mail is **not documented by Proton**; it is based on a third-party test ([nanoclaw#4218](https://github.com/nanocoai/nanoclaw/issues/4218)). If Proton changes the headers, mail falls to "not verified", never the other way.
- **Do not import mail into the bot's account.** Imported mail (Easy Switch, connected Gmail, IMAP uploads into the inbox) keeps the headers of the original file, so it cannot be told apart from real mail. Do not use the import features on the bot's account.
- **Proton's terms.** Bridge is a desktop app of Proton; check [Proton's terms](https://proton.me/legal/terms) for your use. Bridge tells Proton the IMAP client's name (`dsh-bots`).
- **Bridge's own reports.** Bridge can send crash reports to Proton (Sentry); the telemetry setting does not cover them.
- **Bridge talks to Proton even with updates off.** It checks for updates and loads feature flags (Unleash) at every start. The very first start can download an update (about 87 MB) into `data/protonmail/bridge-v3/updates` before the plugin has turned automatic updates off; the plugin never runs anything from there.
- **Logs.** Bridge's logs (`proton-bridge/data/protonmail/bridge-v3/logs`) contain the user names of the accounts that sign in.
- **The gRPC socket and `grpcServerConfig.json`** (mode 0644, it holds the token) are protected only by the 0700 directories around them, the same as the pass store.
- **gpg-agent** runs for the isolated GnuPG home while Bridge uses the pass store. The plugin stops it (`gpgconf --kill gpg-agent` with that home) after it sets up the pass store and whenever it stops Bridge.
- **Secrets in memory.** The plugin fills the bytes of a password or code with zeros after it hands them to gRPC, but the copy that gRPC encodes for the request is not under its control and is not zeroed.
- **Removing leaves data behind.** Disconnecting an account logs it out of Bridge and removes it, but the vault, the cache of decrypted mail, the logs and the GPG key stay. To remove everything, stop DSH and delete `<DSH home>/bot-connector-proton/` (for example `rm -rf ~/.dsh/bot-connector-proton` for the default home).

## Licenses

The package is `MIT AND GPL-3.0-or-later`: the plugin's own code is MIT (`LICENSE`). `proto/bridge.proto` is copied unchanged from [ProtonMail/proton-bridge](https://github.com/ProtonMail/proton-bridge/blob/v3.27.2/internal/frontend/grpc/bridge.proto) at tag v3.27.2 and is licensed GPL-3.0-or-later by Proton AG; the full text of the GPL is in `proto/COPYING` and the source is named in `proto/README.md`. Bridge itself (GPL-3.0) is downloaded from Proton at run time and is not part of this package.

## Sender address

A Proton account can have more than one address, for example an alias. Bridge runs in the combined address mode, whose SMTP accepts any address of the account as From, so the bot can send from each of them. `protonmail_list_addresses` lists the addresses and marks the main one. `send`, `reply`, `forward`, `create_draft` and `update_draft` take an optional `from`. Without it, the bot uses the main address for a new mail, and for a reply, a forward or a reply draft it uses the one address of the account in the original mail's To and Cc. If the original has no such address or more than one, the bot uses the main address. If the main address is not one of the account's addresses, the bot refuses instead of sending from it.

## Sending drafts

`protonmail_send_draft` reads a saved plain-text draft again, sends it over SMTP as the owner approved it, and then deletes it from Drafts. It leaves out the reference to the draft itself that Bridge adds to References, so Bridge does not delete the draft on its own. If the draft cannot be deleted after sending, the tool still reports the mail as sent and refuses to send that draft again until DSH restarts. Bridge drops In-Reply-To and References when a draft is saved over IMAP (read from Bridge's source, not yet checked on a real Bridge), so a reply draft made with `protonmail_create_draft` may not stay in its conversation.

## Development

The tests run against `dev/fake-proton-bridge` (repository root, never published): a fake Bridge that speaks the part of the gRPC API the plugin uses with the same handshake, serves IMAP and SMTP through `dev/fake-mail`, and has admin hooks for the human check, two-step codes, mailbox passwords, free plans, sign-outs, syncs and restarts. The fake also holds a single-instance lock, loads its accounts late, and can report port conflicts, a forced update and bad events. The installer is tested against a local download server with a test signing key, including redirects and stalled downloads. `scripts/connector-proton/bump-bridge.mjs` also reads Proton's signed release feed and shows whether the version is a full Stable release and whether its SHA-512 matches.
