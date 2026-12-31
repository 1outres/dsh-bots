# Contributing to dsh-bots

There are two npm packages under `packages/`: `@loutres/dsh-bot-core` (the bots themselves) and `@loutres/dsh-bots` (every other plugin, one row each). Each is a bundle of its own. Users add only `@loutres/dsh-bots`: it lists bot-core and the connector platform (`@loutres/dsh-connectors` and `@loutres/dsh-connectors-default`) in `dependencies`, and its `cordis.patch.yml` adds bot-core's row `bot-core` and the platform rows, so one install brings them all.

## Requirements

- DeepSeek Harness `>=0.3.0-rc.1 <0.5.0-0` (every package's `engines.dsh`). The tree is checked against 0.4.0-rc.2: every `@deepseek-ai/dsh-*` dependency, `UPSTREAM_DSH_VERSION` and `DSH_VERSION` in `infra/release.env` name it, and it must be inside that range
- Node.js 24.22.3 or a newer 24.x, pnpm 12 (`nix develop` provides Node 24 and pnpm)
- Python 3.11 or newer with Pillow (`python3-pil` on Debian and Ubuntu; `nix develop` provides both), for the tests of the agents written in Python
- A JDK 21 (`nix develop` provides it), for the tests of the helper that runs in Android and to build it; see `packages/dsh-bots/rows/android-device/README.md`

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

## Developing with the connector platform

`@loutres/dsh-connectors` and `@loutres/dsh-connectors-default` are developed in the sibling checkout `../dsh-connectors` and are not on npm yet. Build that checkout and link it in every worktree:

```
cd ../dsh-connectors
pnpm install
pnpm build
cd ../dsh-bots
pnpm link-platform
```

`pnpm link-platform` links both platform packages into this checkout. It finds the platform checkout beside the main checkout from a worktree too; pass its path as an argument when it is elsewhere. It leaves `package.json`, `pnpm-workspace.yaml` and `pnpm-lock.yaml` as committed: `pnpm link` itself adds `overrides` with `link:` to `pnpm-workspace.yaml` and link resolutions to `pnpm-lock.yaml`, and the script restores both afterwards. It also writes the ignored `.pnpmfile.mjs`, which stops pnpm from checking the install before each script because the platform packages cannot be installed from npm yet. `pnpm unlink-platform` removes the links and the `.pnpmfile.mjs`. Run `pnpm build` in `../dsh-connectors` again after changing the platform: this repository reads its `lib/` and `.d.ts` files, not its `src/`.

`pnpm test` checks that the committed manifests and `pnpm-workspace.yaml` have no `link:` entries. Until the platform is published, `pnpm-lock.yaml` has no entries for the two platform packages, so a fresh `pnpm install` and CI cannot resolve them; the design keeps CI from running on this repository's main branch until the platform is published. Once it is on npm, run `pnpm unlink-platform` and then `pnpm install` to lock the published versions.

Install a local checkout into DSH with `pnpm link-profile <profile>`: it adds `packages/dsh-bot-core`, `packages/dsh-bots` and the checkout root to the profile. Link the root too, so DSH uses its own copies of the peer dependencies for every workspace package, as with an npm install; without it, bot VMs get the repository's ripgrep path and grep/glob fail there. The bots' VMs need a VM host: build one in dsh-bots settings → VM host (**Build on another machine** with a throw-away VM keeps your own machine's Incus as it is), or use an existing server's trust token; [infra/vm/README.md](infra/vm/README.md) describes what the build sets up and how to run `infra/vm/host-setup.sh` by hand, [docs/specs/vm-host-modes.md](docs/specs/vm-host-modes.md) the build, and `infra/incus/create-project.sh` the project for an Incus server that runs other things.

## Packages

| Package or row                        | Row id                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@loutres/dsh-bot-core`               | `bot-core`              | Registers the `bot` Host service that the other bot plugins use, and the Bots section of the Web UI.                                                                                                                                                                                                                                                                                                                   |
| `@loutres/dsh-bots`                   | `bot-ui`                | Loads the browser screens of the rows below (the connector pages and the desktop panel). Its row has no Host behavior.                                                                                                                                                                                                                                                                                                 |
| `@loutres/dsh-bots/vm`                | `bot-vm`                | Runs every bot in its own VM (Incus or Proxmox VE): bot Agents execute there over SSH, never on the Host. Its preset rows are `@loutres/dsh-bots/vm/ssh`, `/guest-tcp`, `/full-access-policy`, `/fs`, `/subprocess`, `/sandbox` and `/ptc-runtime`.                                                                                                                                                                    |
| `@loutres/dsh-bots/web`               | `bot-web`               | Searches the web and reads pages for every bot through Exa, with the bots' own Exa API key (dsh-bots settings → Web lookup), apart from the Host's web settings.                                                                                                                                                                                                                                                       |
| `@loutres/dsh-bots/discord`           | `bot-discord`           | Connects each bot to its own Discord bot at one home (DMs with its owner, or a server channel): messages there (with attachments) reach the bot's Main session; its replies, files and notices come back; its questions, approvals and plan reviews are answered with buttons, menus and forms; connector actions are posted there and decided by the owners; `/stop`, `/status`, `/pending` and (owners only) `/new`. |
| `@loutres/dsh-bots/matrix`            | `bot-matrix`            | Connects each bot to a Matrix account of its own on a self-hosted homeserver (Synapse or Tuwunel), as an application service, at one home (a direct chat with its owner, or a room): messages there reach the bot's Main session and its replies, files and cards come back; the homeserver is set once in dsh-bots settings.                                                                                          |
| `@loutres/dsh-bots/connector-desktop` | `bot-connector-desktop` | A connector of the connector platform: the `desktop` connector, a desktop in each bot's VM (XFCE, LibreOffice, Google Chrome) that the bot reads through the accessibility tree and operates with input, and that a person watches and takes over in the bot's Desktop panel; off until enabled per bot.                                                                                                               |
| `@loutres/dsh-bots/connector-browser` | `bot-connector-browser` | A connector of the connector platform: the `browser` connector, where each bot drives the Google Chrome on its VM's desktop with Playwright MCP inside the VM (snapshots, forms, screenshots); requires the desktop connector, so a person sees and takes over the same Chrome in the Desktop panel; off until enabled per bot.                                                                                        |
| `@loutres/dsh-bots/connector-android` | `bot-connector-android` | A connector of the connector platform: the `android` connector, an Android emulator with Google Play in the bot's VM that the bot reads as screen elements and operates with touch and keys; needs nested virtualization in the VM and the owner's agreement to the Android SDK license; off until enabled per bot.                                                                                                    |
| `@loutres/dsh-bots/connector-phone`   | `bot-connector-phone`   | A connector of the connector platform: the `phone` connector, real Android phones on the DSH Host that the owner lends to one bot at a time; the bot asks for one, and a phone goes to another bot only after a factory reset ([design](docs/specs/bot-phone.md)); off until enabled per bot.                                                                                                                          |
| `@loutres/dsh-bots/vault-1password`   | `bot-vault-1password`   | 1Password as a password manager of the bots: the owner connects service accounts (read access to a vault for the bots) and gives bots logins; passwords and one-time codes are read with a 1Password CLI the plugin downloads, verifies against pinned SHA-256 and runs with an environment of its own ([setup](docs/1password.md)).                                                                                   |
| `@loutres/dsh-bots/vault-bitwarden`   | `bot-vault-bitwarden`   | Bitwarden and Vaultwarden as a password manager of the bots: the owner connects the bot account's personal API key (user.<uuid>) and gives bots logins; passwords, one-time codes and passkeys are read from the server API and decrypted on the Host, with no CLI, process or file ([setup](docs/bitwarden.md)).                                                                                                      |

`packages/dsh-bots` keeps each row apart: its code in `src/<name>/` (the row's entry is `src/<name>/index.ts`), its tests in `test/<name>/`, and its icon, locale, README and the files it reads at run time (such as `vm/` and `proto/`) in `rows/<name>/`. The build writes every entry to `lib/<name>/` in one esbuild run with code splitting, so code that several rows use (such as the mail library) is one module in `lib/chunks/` and has one instance. The manifest exports each row as `./<name>`, with `./<name>/icon` and `./<name>/locale/*.json`, because DSH reads a row's icon and description from the row's name. `scripts/rows-manifest.mjs` computes these exports and the rows of `cordis.patch.yml` from `src/`, and `pnpm test` checks the manifest against it.

A row imports another row only through that row's `index.ts` or `entries/` (design rule 15, `test/design-rules-structure.test.ts`). The browser part of every row is in one client: `src/ui/client/index.ts` applies the `client/` of each row, and DSH loads it with the `bot-ui` row (`@loutres/dsh-bots`), the only row named after the package.

A row listed in `LIBRARY_ROWS` of `scripts/package-kinds.mjs` is a library: it builds only `src/<name>/index.ts` and `src/<name>/entries/<entry>.ts` (exported as `./<name>` and `./<name>/<entry>`), and is not a row (no patch row, locale, icon or `inject`), so `pnpm test` checks it as a library. There are three: `vm-agent`, the Host side parts that connectors share to work in a bot's VM ([README](packages/dsh-bots/rows/vm-agent/README.md)), `handoff`, how a person takes over from a bot and hands back ([README](packages/dsh-bots/rows/handoff/README.md)), and `android-device`, the tools and the adb agent that the connectors for Android devices share ([README](packages/dsh-bots/rows/android-device/README.md)).

bot-core publishes an extra public module with `src/modules/<name>.ts`: the build writes `lib/<name>.js` and the manifest exports it as `./<name>` (`./capabilities`). A row of `@loutres/dsh-bots` does the same with `src/<row>/modules/<name>.ts` or `src/<row>/plugins/<name>.ts` (exported as `./<row>/<name>`; the VM's preset rows are built this way).

A row id (`bot-<name>`) is the settings namespace the plugin reads, and it stayed the same when the plugins moved into `@loutres/dsh-bots`; disable the row (on the package's page in **Plugins**, or in a profile patch) to turn the plugin off without uninstalling it.

## Adding a plugin

```
pnpm new-plugin discord   # adds the row @loutres/dsh-bots/discord with row id bot-discord
```

The generator creates `src/<name>/index.ts` and `rows/<name>/` (icon, locale and README), adds the row's exports to `packages/dsh-bots/package.json` and its row to `cordis.patch.yml`. It leaves TODO text that `pnpm test` rejects until you write the descriptions. A row with a browser part adds `src/<name>/client/index.ts` and lists it in `src/ui/client/index.ts`.

A plugin that uses the core service:

1. `@loutres/dsh-bots` lists `@loutres/dsh-bot-core` in `dependencies`, not in `peerDependencies`: DSH does not install peers, and it loads a row from a bundle only when that bundle lists the row's package in its own `dependencies`. The row imports only its types.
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

`dev/connector-probe` holds dummy connectors of the connector platform for trying the bot Connectors pages and connector approvals: `probemail` (Main only, `probemail_send` asks first with a snapshot read from the VM and only records the message), `probe` (every session of the bot: it prepares the bot's VM with a marker file, keeps a resident `cat` process per bot, runs commands there and returns a PNG drawn in the VM; `probe_hidden` is disallow) and, with `CONNECTOR_PROBE_MANY_TOOLS=1`, `probewide` (30 tools named like the browser connector's, a choice and an integer setting). It registers them with `connectorHub.registerConnector`, uses the bot's environment capability and registers Probe's VM minimum with `bot.registerConnectorMinimum`. With `CONNECTOR_PROBE_DIR` set, a file trigger (`enable`, `states`, `retry`, `permission`, `list`) adds the platform entry to the bot and sets its overrides; unset, it touches no file. It lives outside `packages/`, so it is never built, published or part of `@loutres/dsh-bots`, but it is a bundle of its own: install it with `plugin_manager` `install_bundle` (or **Plugins** > **Add plugin**) and the absolute path of `dev/connector-probe`, without a restart, and remove it when the test is over. See [its README](dev/connector-probe/README.md), including the VM memory Probe needs under `CONNECTOR_PROBE_MIN_MEMORY_MIB`.

`dev/fake-vault` is a fake password manager (provider `fake-vault`, docs/specs/bot-vaults.md §14), test pages for logins, one-time codes and passkeys (`node dev/fake-vault/cli.js`), and a platform connector `vaultprobe` that fills one field of a login through the bot's vault capability; install it like the connector probe, as a bundle from its absolute path, into verification profiles only. bot-core's vault tests use its provider. See [its README](dev/fake-vault/README.md).

`dev/web-probe` is the spike of `docs/specs/bot-web.md`: one package with a Host role (a fake Exa API and file triggers) and a group role (a search provider inside an isolated preset group), to check a second `@deepseek-ai/dsh-web` against the Host's (see its header). Verification profiles only, like the connector probe.

## Design rules

`pnpm lint` and `pnpm test` enforce the design of `dsh-bot-core` and of channel plugins: see [docs/design-rules.md](docs/design-rules.md).

## Releasing

[infra/RELEASING.md](infra/RELEASING.md) has the steps (npm packages, the base image on GitHub Releases, `infra/release.env`, the README's plugin version).
