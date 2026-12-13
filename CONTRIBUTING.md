# Contributing to dsh-bots

There are two npm packages under `packages/`: `@loutres/dsh-bot-core` (the bots themselves) and `@loutres/dsh-bots` (every other plugin, one row each, and the mail library). Each is a bundle of its own.

## Requirements

- DeepSeek Harness exactly 0.3.0-rc.1
- Node.js 24.22.3 or a newer 24.x, pnpm 12 (`nix develop` provides Node 24 and pnpm)

## Development

```
pnpm install
pnpm build        # packages/*/src -> packages/*/lib (esbuild)
pnpm dev          # watch mode
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm-workspace.yaml` turns off the native builds of `@deepseek-ai/dsh-subprocess-local`, `koffi` and `node-pty` in `allowBuilds`: they are peers of `@deepseek-ai/dsh-ssh`, installed only for type checking, so this repository never needs their builds.

Install a local checkout into DSH with `pnpm link-profile <profile>`: it adds `packages/dsh-bot-core`, `packages/dsh-bots` and the checkout root to the profile. Link the root too, so DSH uses its own copies of the peer dependencies for every workspace package, as with an npm install; without it, bot VMs get the repository's ripgrep path and grep/glob fail there. The bots' VMs need a VM host: build one in dsh-bots settings → VM host (**Build on another machine** with a throw-away VM keeps your own machine's Incus as it is), or use an existing server's trust token; [infra/vm/README.md](infra/vm/README.md) describes what the build sets up and how to run `infra/vm/host-setup.sh` by hand, [docs/specs/vm-host-modes.md](docs/specs/vm-host-modes.md) the build, and `infra/incus/create-project.sh` the project for an Incus server that runs other things.

## Packages

| Package or row                        | Row id                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@loutres/dsh-bot-core`               | `bot-core`               | Registers the `bot` Host service that the other bot plugins use, and the Bots section of the Web UI.                                                                                                                                                                                                                                                                                                                   |
| `@loutres/dsh-bots`                   | `bot-ui`                 | Loads the browser screens of the rows below (the desktop panel and the Proton Mail sign-in). Its row has no Host behavior.                                                                                                                                                                                                                                                                                             |
| `@loutres/dsh-bots/vm`                | `bot-vm`                 | Runs every bot in its own VM (Incus or Proxmox VE): bot Agents execute there over SSH, never on the Host. Its preset rows are `@loutres/dsh-bots/vm/ssh`, `/guest-tcp`, `/full-access-policy`, `/fs`, `/sandbox` and `/ptc-runtime`.                                                                                                                                                                                   |
| `@loutres/dsh-bots/web`               | `bot-web`                | Searches the web and reads pages for every bot through Exa, with the bots' own Exa API key (dsh-bots settings → Web lookup), apart from the Host's web settings.                                                                                                                                                                                                                                                       |
| `@loutres/dsh-bots/discord`           | `bot-discord`            | Connects each bot to its own Discord bot at one home (DMs with its owner, or a server channel): messages there (with attachments) reach the bot's Main session; its replies, files and notices come back; its questions, approvals and plan reviews are answered with buttons, menus and forms; connector actions are posted there and decided by the owners; `/stop`, `/status`, `/pending` and (owners only) `/new`. |
| `@loutres/dsh-bots/matrix`            | `bot-matrix`             | Connects each bot to a Matrix account of its own on a self-hosted homeserver (Synapse or Tuwunel), as an application service, at one home (a direct chat with its owner, or a room): messages there reach the bot's Main session and its replies, files and cards come back; the homeserver is set once in dsh-bots settings.                                                                                          |
| `@loutres/dsh-bots/connector-desktop` | `bot-connector-desktop`  | The `desktop` connector: a desktop in each bot's VM (XFCE, LibreOffice, Google Chrome) that the bot reads through the accessibility tree and operates with input, and that a person watches and takes over in the bot's Desktop panel; off until enabled per bot.                                                                                                                                                      |
| `@loutres/dsh-bots/connector-browser` | `bot-connector-browser`  | The `browser` connector: each bot drives the Google Chrome on its VM's desktop with Playwright MCP inside the VM (snapshots, forms, screenshots); requires the desktop connector, so a person sees and takes over the same Chrome in the Desktop panel; off until enabled per bot.                                                                                                                                     |
| `@loutres/dsh-bots/connector-google`  | `bot-connector-google`   | Gmail, Google Calendar and Google Drive connectors: bots act as the Google accounts assigned to them (tokens on the Host), sending, file changes others see and sharing only after the owner approves, new mail and calendar changes as events.                                                                                                                                                                        |
| `@loutres/dsh-bots/connector-proton`  | `bot-connector-proton`   | The Proton Mail connector (`protonmail`): bots use the Proton Mail accounts assigned to them through the official Proton Mail Bridge on the Host, sending and deleting only after the owner approves, new inbox mail as events.                                                                                                                                                                                        |
| `@loutres/dsh-bots/connector-outline` | `bot-connector-outline`  | The Outline connector (`outline`): bots search, read and write in an Outline wiki as the Outline users assigned to them, with an API key the owner enters (kept on the Host); publishing, moving, archiving, deleting, editing documents others can see and comments only after the owner approves.                                                                                                                    |
| `@loutres/dsh-bots/connector-redmine` | `bot-connector-redmine`  | The Redmine connector (`redmine`): bots search and read Redmine issues, projects, members, versions, choices, time entries and wiki pages as the Redmine users assigned to them, with an API key the owner enters (kept on the Host); they upload files and save attachments freely, and create, change and delete issues, time entries, wiki pages and attachments only after the owner approves.                     |
| `@loutres/dsh-bots/connector-mcp`     | `bot-connector-mcp`      | Gives the bots and Workspaces any MCP server the owner adds: its tools, their permissions, accounts with a token or a header, and tool changes only after the owner accepts them.                                                                                                                                                                                                                                      |
| `@loutres/dsh-bots/vault-1password`   | `bot-vault-1password`    | 1Password as a password manager of the bots: the owner connects service accounts (read access to a vault for the bots) and gives bots logins; passwords and one-time codes are read with a 1Password CLI the plugin downloads, verifies against pinned SHA-256 and runs with an environment of its own ([setup](docs/1password.md)).                                                                                   |
| `@loutres/dsh-bots/vault-bitwarden`   | `bot-vault-bitwarden`    | Bitwarden and Vaultwarden as a password manager of the bots: the owner connects the bot account's personal API key (user.<uuid>) and gives bots logins; passwords, one-time codes and passkeys are read from the server API and decrypted on the Host, with no CLI, process or file ([setup](docs/bitwarden.md)).                                                                                                      |
| `@loutres/dsh-bots/mail`              | — (a library, not a row) | Mail for connectors: IMAP and SMTP with a pinned certificate, MIME, Authentication-Results and sender rules, and the connector tools, inbox events and sent recipients built from them (`./mail/imap` holds the protocol part). The Gmail connector uses its generic parts; the Proton Mail connector builds on all of it.                                                                                             |

`dev/fake-google` is a fake Google (OAuth, Gmail, Calendar) for the Google connector's tests and verification DSHs (`node dev/fake-google/cli.js`); like the probes it is never built, published or bundled. `dev/fake-mail` is an in-memory IMAP and SMTP server (STARTTLS with test certificates) for the mail library's tests and the fake Proton Mail Bridge.

`packages/dsh-bots` keeps each row apart: its code in `src/<name>/` (the row's entry is `src/<name>/index.ts`), its tests in `test/<name>/`, and its icon, locale, README and the files it reads at run time (such as `vm/` and `proto/`) in `rows/<name>/`. The build writes every entry to `lib/<name>/` in one esbuild run with code splitting, so code that several rows use (such as the mail library) is one module in `lib/chunks/` and has one instance. The manifest exports each row as `./<name>`, with `./<name>/icon` and `./<name>/locale/*.json`, because DSH reads a row's icon and description from the row's name. `scripts/rows-manifest.mjs` computes these exports and the rows of `cordis.patch.yml` from `src/`, and `pnpm test` checks the manifest against it.

A row imports another row only through that row's `index.ts` or `entries/` (design rule 15, `test/design-rules-structure.test.ts`). The browser part of every row is in one client: `src/ui/client/index.ts` applies the `client/` of each row, and DSH loads it with the `bot-ui` row (`@loutres/dsh-bots`), the only row named after the package.

A row listed in `LIBRARY_ROWS` of `scripts/package-kinds.mjs` is a library: it builds only `src/<name>/index.ts` and `src/<name>/entries/<entry>.ts` (exported as `./<name>` and `./<name>/<entry>`), and is not a row (no patch row, locale, icon or `inject`), so `pnpm test` checks it as a library.

bot-core publishes an extra public module with `src/modules/<name>.ts`: the build writes `lib/<name>.js` and the manifest exports it as `./<name>` (`./mcp`). A row of `@loutres/dsh-bots` does the same with `src/<row>/modules/<name>.ts` or `src/<row>/plugins/<name>.ts` (exported as `./<row>/<name>`; the VM's preset rows are built this way).

A row id (`bot-<name>`) is the settings namespace the plugin reads, and it stayed the same when the plugins moved into `@loutres/dsh-bots`; disable the row (on the package's page in **Plugins**, or in a profile patch) to turn the plugin off without uninstalling it.

## Adding a plugin

```
pnpm new-plugin discord   # adds the row @loutres/dsh-bots/discord with row id bot-discord
```

The generator creates `src/<name>/index.ts` and `rows/<name>/` (icon, locale and README), adds the row's exports to `packages/dsh-bots/package.json` and its row to `cordis.patch.yml`. It leaves TODO text that `pnpm test` rejects until you write the descriptions. A row with a browser part adds `src/<name>/client/index.ts` and lists it in `src/ui/client/index.ts`.

A plugin that uses the core service:

1. `@loutres/dsh-bots` lists `@loutres/dsh-bot-core` in `peerDependencies`; the row imports only its types.
2. Declare `export const inject = ["bot"]` so the row stays inactive without `bot-core`.
3. Read the service with `ctx.get("bot")` in the row's `src/<name>/index.ts` (the one exception to rule 8 there).

The build keeps every `@loutres/*` import external, so bot-core is never built into `@loutres/dsh-bots`. `test/packages-bundle.test.ts` checks that the build of `@loutres/dsh-bots` holds no code from outside the package, imports at run time only the packages its manifest installs, and builds every source file into one output.

### Channel plugins

A channel plugin (Discord; later Telegram, Slack…) registers a `BotChannel` with `registerChannel`: an id, a name, optional `setup` steps (one short line each, listed by the welcome guide), the **fields** of its per-bot settings (`secret`, `text`, `pick`, `list`; a `pick` and a list's items can be picked from options the channel gives, `options`; each with `agent`, what it means for the bot and whether the bot may change it, `bot_settings`), which list field names the bot's **owners** there (`owners`), its **capabilities**, an optional `formatHint` (one English line on how it renders messages, for the bot's prompt), `audience(values)` (whether only the owners see the home, `owners`, or other people too, `shared`; bot-core asks the owner before a Space link of a bot whose home is shared), optional `check` (whether settings fit together, asked before a save), `inspect` (an account, links and warnings beside the fields) and `settingsVersion` with `upgradeSettings` (stored settings of an older shape are upgraded once), and `connect(link)`. The contract (`packages/dsh-bot-core/src/channel-contract.ts`) is a set of channel-independent units of exchange with the bot's Main session:

- **Outputs** (bot-core → channel, `BotChannelConnection.receive`, one at a time, in order): a reply, a file the bot sends, an interaction opened, updated (a timed question's wait) or closed (with who answered it, the Web UI or which channel, and the answer; or withdrawn), a turn state (started, completed, failed, cancelled), a connector action created or changed (to a channel that presents them).
- **Inputs** (channel → bot-core, on the `BotChannelLink`): a message (where it was written, who wrote it — id, display name, handle, whether a bot —, text and attachments, `deliver`; bot-core decides whether the sender is an owner and writes the header line the bot reads it with), an answer to an interaction by id (`answer`), "a person started answering" for a timed question (`hold`), an operation (`run("stop" | "status" | "new", person)`; `new` only for the owners the settings list), a decision on a connector action with the person's channel id (`decide`, taken only from the owners the settings list); plus `report` (the connection's state, shown in the Channels dialog) and `activity()`.
- **Capabilities**: attachments (count and size), files (size), turns, which interaction kinds, which commands, whether it presents connector actions to the owners (`connectorActions: true`, which needs `owners`; an empty owners list lets nobody decide), and whether it takes the bot's name and avatar (`profile: { name, avatar }`: bot-core then offers a per-bot switch and sends a `profile` output with the name and a PNG of the avatar, docs/specs/bot-channel-profile.md). bot-core sends a channel nothing it did not declare and refuses input beyond it; there is no substitute presentation (what a channel cannot show is answered in the Web UI).

bot-core does everything that is not specific to the channel (bot-core's README, "Channels"): it stores each bot's settings (secrets in DSH's credential store), renders the settings form in the bot's **Channels** dialog from the fields, connects every listed bot whose settings are enabled and complete, turns messages into prompts the way DSH's Web composer sends them, saves attachments in the bot's environment, and runs the operations. A channel only presents and converts. A settings change closes the connection and connects again (a change of the profile sync alone does not). Channel plugins never touch DSH's session, tool or credential services (rules 16, 17) nor the Host's files and processes (rule 35).

Inside `@loutres/dsh-bots` the rows import each other with relative paths. `tsconfig.json` maps `@loutres/dsh-bot-core` to its `src`, so type checking needs no build; at run time a package resolves to its `lib/`.

## Verification-only plugins

`dev/connector-probe` holds dummy connectors for trying the Connectors settings and connector approvals: `probemail` (Main only, `probemail_send` asks first with a snapshot read from the VM and only records the message), `probe` (every session of the bot: it prepares the bot's VM with a marker file, keeps a resident `cat` process per bot, runs commands there and returns a PNG drawn in the VM; `probe_hidden` is disallow) and, with `CONNECTOR_PROBE_MANY_TOOLS=1`, `probewide` (30 tools named like the browser connector's, a choice and an integer setting). With `CONNECTOR_PROBE_DIR` set, a file trigger enables them, reads their states and changes permissions; unset, it touches no file. It lives outside `packages/`, so it is never built, published or part of `@loutres/dsh-bots`, but it is a bundle of its own: install it with `plugin_manager` `install_bundle` (or **Plugins** > **Add plugin**) and the absolute path of `dev/connector-probe`, without a restart, and remove it when the test is over. See [its README](dev/connector-probe/README.md), including the VM memory Probe needs under `CONNECTOR_PROBE_MIN_MEMORY_MIB`.

`dev/fake-vault` is a fake password manager (provider `fake-vault`, docs/specs/bot-vaults.md §14) and test pages for logins, one-time codes and passkeys (`node dev/fake-vault/cli.js`); install it like the connector probe, as a bundle from its absolute path, into verification profiles only. bot-core's vault tests use its provider. See [its README](dev/fake-vault/README.md).

`dev/web-probe` is the spike of `docs/specs/bot-web.md`: one package with a Host role (a fake Exa API and file triggers) and a group role (a search provider inside an isolated preset group), to check a second `@deepseek-ai/dsh-web` against the Host's (see its header). Verification profiles only, like the connector probe.

## Design rules

`pnpm lint` and `pnpm test` enforce the design of `dsh-bot-core` and of channel plugins: see [docs/design-rules.md](docs/design-rules.md).

## Releasing

[infra/RELEASING.md](infra/RELEASING.md) has the steps (npm packages, the base image on GitHub Releases, `infra/release.env`, the README's plugin version).
