# dsh-bots

Bots for [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh). Each bot runs in its own virtual machine with its own desktop and browser, talks with you in Discord, and can use your Gmail, Google Calendar and Google Drive, Proton Mail, Outline wiki, Redmine and any MCP server you add, and can log in with the logins you pick in 1Password or Bitwarden, asking you before it sends or changes anything others see. The connector hub and its default connectors come from [@loutres/dsh-connectors](https://github.com/1outres/dsh-connectors), which this package installs; you still add only @loutres/dsh-bots. Connecting Outline: [docs/outline-connector-setup.md](docs/outline-connector-setup.md); Redmine: [docs/redmine-connector-setup.md](docs/redmine-connector-setup.md).

## Install

1. **In DSH** (DeepSeek Harness `>=0.3.0-rc.1 <0.5.0-0` on any system it runs on, NixOS, Arch, WSL and macOS too, with OpenSSH's `ssh`): in DSH's **Plugins** screen, press **Add plugin** and add `@loutres/dsh-bots`. It brings `@loutres/dsh-bot-core` (the bots themselves) with it and loads it too, so this one package is all you add.
   - It asks you to allow the install script of `protobufjs` (a package the Proton Mail row uses). Press **Allow these scripts and retry**.
   - When the screen shows **Activate now**, press it, then **reload the page**. Until you reload, the page still follows the old plugins, so **dsh-bots settings** can miss some sections (Matrix).

   From a shell instead (copy the line as it is, with the single quotes):

   ```sh
   dsh plugin --profile web add '--allow-build=!protobufjs' @loutres/dsh-bots@0.9.0
   ```

   `'--allow-build=!protobufjs'` tells pnpm not to run the install script of `protobufjs`, which the Proton Mail row uses through `@grpc/grpc-js` and `@grpc/proto-loader`. The script only prints a warning, so the plugin works without it. pnpm writes `allowBuilds: protobufjs: false` into the profile's `pnpm-workspace.yaml`, so later `dsh plugin` commands (`remove` too) need no flag. The single quotes keep the shell from reading `!`.

   Without the flag, `dsh plugin … add` stops with `ERR_PNPM_IGNORED_BUILDS: protobufjs` and exit code 1. The package is then in the profile's `node_modules`, but not in its bundles, so DSH does not load it; `dsh plugin … remove` stops in the same way and leaves the package in the bundles. Running `add` again, even with the flag, does not finish it. To finish it, add these lines to `~/.dsh/profiles/web/pnpm-workspace.yaml`, then remove the package and add it again:

   ```yaml
   allowBuilds:
     protobufjs: false
   ```

   ```sh
   dsh plugin --profile web remove @loutres/dsh-bots
   dsh plugin --profile web add @loutres/dsh-bots@0.9.0
   ```

   The **Plugins** screen asks about the script itself, so it does not have this problem.

   Each plugin in `@loutres/dsh-bots` is a row of its own: the VM, Discord, Matrix, the desktop and browser connectors, each password manager and web search. The connector hub and the default connectors (Google, Proton Mail, Outline, Redmine, MCP and others) are rows of `@loutres/dsh-connectors-default`, which this package installs and loads. You can turn off a row you do not use on the package's page in **Plugins**. [CONTRIBUTING.md](CONTRIBUTING.md#packages) lists the rows.

   You do not need to add `@loutres/dsh-bot-core` on its own. If you added it as well (for example, with an earlier build of 0.6.0 that asked for it first), it does no harm: both packages add the same row `bot-core`, and DSH keeps one row for one id, so bot-core still loads only once, from the copy that `@loutres/dsh-bots` brings. You can remove the extra `@loutres/dsh-bot-core` from **Plugins**; the bots keep working.

2. In DSH: **dsh-bots settings** → **VM host**, and choose where the bots' VMs run:
   - **Build on this machine** or **Build on another machine** (over SSH): x86_64 with KVM, Debian 13 or 12, Ubuntu 24.04 or Fedora 42+. The plugin installs and sets up Incus there itself; you enter the sudo password, or add its SSH key for another machine.
   - **Use an existing server**: an Incus server (paste the trust token its administrator gives you) or a Proxmox VE 9 node (enter the API token and the pool its administrator gives you).

An Incus server that already runs other things: its administrator creates a project and a token for the bots instead (no root; see [the options](infra/incus/create-project.sh)):

```sh
curl -fsSL https://codeload.github.com/1outres/dsh-bots/tar.gz/v0.9.0 | tar -xz --strip-components=1 dsh-bots-0.9.0/infra
infra/incus/create-project.sh --help
```

A Proxmox VE node: its administrator runs, as root on the node, a script that makes a pool, a storage, a role, a user with an API token limited to them, and checks the datacenter firewall ([details](infra/proxmox/README.md)). The node's bridge must be routed to the DSH host, which connects to each bot VM's SSH directly:

```sh
curl -fsSL https://codeload.github.com/1outres/dsh-bots/tar.gz/v0.9.0 | tar -xz --strip-components=1 dsh-bots-0.9.0/infra
infra/proxmox/create-pool.sh --help
```

Or paste this to a coding agent (DeepSeek Harness, Claude Code, Codex, …):

```
Set up dsh-bots: follow https://raw.githubusercontent.com/1outres/dsh-bots/main/docs/agent-setup.md
```

## Upgrading from 0.7.x

0.8.0 moves the connector code into the connector platform. You still add only `@loutres/dsh-bots`: it installs the platform and its default connectors with the bots.

- **Your connector data moves once.** On the first start, dsh-bots settings → **Migration** shows what moved, what is still waiting and what was not moved, including why. The old connector rows are no longer loaded.
- **Old profile overrides.** Overrides in your profile's `cordis.patch.yml` that name the removed rows (`bot-connector-google`, `bot-connector-proton`, `bot-connector-outline`, `bot-connector-redmine`, `bot-connector-mcp`) are skipped by DSH with a warning. You can remove them; write the settings you still need for the new platform rows again. On the first start, a `disabled: true` on an old row is copied once to the rows that replace it (for example `bot-connector-proton` to `connector-proton` and `connector-proton-provider`), so a connector you turned off stays off. Other settings of the old rows are not copied.
- **Google OAuth redirect URI.** If you set up your own Google OAuth client, add `<origin>/connector-hub/oauth/callback` to it in Google Cloud before the next sign-in. The **Migration** section shows the address. Existing accounts keep refreshing as before.
- **Tool execution.** PTC and native tool execution work as before.

## Upgrading from 0.4.x or 0.5.x

1. Upgrade DeepSeek Harness to the version under "Install".
2. Add `@loutres/dsh-bots` as above, and remove the old packages (`@1outres/dsh-bots`, or `@loutres/dsh-bot-*` of 0.5.x) in **Plugins** or with `dsh plugin --profile web remove`.
3. Start DSH. You do not need to press anything; the rest happens by itself:

- **The VM host.** 0.4.x used this machine's Incus through its Unix socket, and 0.5.x stored that socket. 0.6.x talks to Incus over HTTPS. If this machine's Incus holds your earlier bots' VMs in one project, and that project is the one dsh-bots uses (`dsh-bots`, or the one 0.5.x stored), dsh-bots chooses it by itself. Through the socket, it turns on Incus's HTTPS API on `127.0.0.1:8443` (only if it is off), and pairs with a client certificate that can use only that project. Incus, the project, the pool and the network stay as they are. If choosing it is not safe (the VMs are in several projects, or in another project than the settings name, or the project was not made for dsh-bots), or it fails, nothing is chosen. In that case, press **Use this host** under **Existing bots' VMs found** in dsh-bots settings → **VM host**.

- **Your settings.** Your profile's `cordis.patch.yml` may name the rows by their old packages (`@1outres/dsh-bot-vm`, `@loutres/dsh-bot-discord`, …). When dsh-bots starts, it changes only these names to the new ones (`@loutres/dsh-bots/vm`, …). The row ids, your settings, `disabled` and your comments stay. The file before the change is kept next to it as `cordis.patch.yml.bak-<time>`, and the DSH log says which rows changed. If DSH does not accept the change, the file is put back, the settings are copied to the new rows, and the log lists the old rows for you to remove.
- **The bots' VMs.** A VM made by an older version can lack the files this version runs in it. Before a bot works, dsh-bots checks those files in its VM. If they differ, the bot's VM page shows **Updating the bot's VM…**, and dsh-bots:
  1. saves the home folder of the VM (without `workspace`, `.ssh`, `.cache` and `lost+found`) to `workspace/.dsh-vm-migrate/<time>/`,
  2. deletes the VM, but not its workspace disk,
  3. makes the VM again from the current base image, with the same workspace disk, SSH keys and pairing,
  4. puts the saved home folder back and deletes the saved copy.

  The workspace (AGENTS.md, SOUL.md, notes, …) and the home folder (for example, the browser's logins) stay. **Programs you installed in the VM with `apt` (or anything else outside the home folder) are not kept**: install them again.

  If the home folder cannot be saved, or the VM does not answer over SSH, the VM is not touched, and the VM page shows why. If the home folder cannot be put back, the saved copy stays where it is, and the VM page shows where.
- A VM that works but was made from an older base image is not made again by itself. Its VM page says so and has a **Create the VM again** button, which does the steps above.
- **A bot whose VM is on another VM host.** dsh-bots notes which VM host each bot's VM was made on. If the chosen VM host has neither the bot's VM nor its workspace, dsh-bots does not make a new, empty one there. The bot's VM page says so and has a **Create the VM here** button. Choose the VM host that holds the VM instead if you want to keep its workspace.
