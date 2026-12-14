# @loutres/dsh-bots

The bot plugins of [dsh-bots](https://github.com/1outres/dsh-bots) for [DeepSeek Harness](https://www.npmjs.com/package/@deepseek-ai/dsh), on top of [`@loutres/dsh-bot-core`](https://www.npmjs.com/package/@loutres/dsh-bot-core). Each plugin is a row of its own, which you can turn off on the package's page in DSH's **Plugins** screen.

## Install

Add only this package. It lists `@loutres/dsh-bot-core` in its `dependencies`, and its patch adds bot-core's row (`bot-core`) too, so DSH installs and loads bot-core with it:

```sh
dsh plugin --profile web add '--allow-build=!protobufjs' @loutres/dsh-bots@0.6.1
```

`'--allow-build=!protobufjs'` tells pnpm not to run the install script of `protobufjs` (the Proton Mail row uses it through `@grpc/proto-loader`; the script only prints a warning). Without it, the command stops with `ERR_PNPM_IGNORED_BUILDS` and exit code 1 before DSH lists the package in the profile.

You do not need to add `@loutres/dsh-bot-core` on its own. If you add it as well, both packages add the row `bot-core`; DSH keeps one row for one id, so bot-core loads only once, from the copy this package brings.

The repository's [README](https://github.com/1outres/dsh-bots#install) has the rest of the setup (the VM host).

## Rows

| Row                                   | Row id                  | Details                                                                    |
| ------------------------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `@loutres/dsh-bots`                   | `bot-ui`                | The browser screens of the rows below                                      |
| `@loutres/dsh-bot-core`               | `bot-core`              | [The bots themselves](https://www.npmjs.com/package/@loutres/dsh-bot-core) |
| `@loutres/dsh-bots/vm`                | `bot-vm`                | [A VM for each bot](rows/vm/README.md)                                     |
| `@loutres/dsh-bots/web`               | `bot-web`               | [Web search with Exa](rows/web/README.md)                                  |
| `@loutres/dsh-bots/discord`           | `bot-discord`           | [Discord](rows/discord/README.md)                                          |
| `@loutres/dsh-bots/matrix`            | `bot-matrix`            | [Matrix](rows/matrix/README.md)                                            |
| `@loutres/dsh-bots/connector-desktop` | `bot-connector-desktop` | [A desktop in the VM](rows/connector-desktop/README.md)                    |
| `@loutres/dsh-bots/connector-browser` | `bot-connector-browser` | [Chrome with Playwright MCP](rows/connector-browser/README.md)             |
| `@loutres/dsh-bots/connector-google`  | `bot-connector-google`  | [Gmail, Google Calendar and Google Drive](rows/connector-google/README.md) |
| `@loutres/dsh-bots/connector-proton`  | `bot-connector-proton`  | [Proton Mail](rows/connector-proton/README.md)                             |
| `@loutres/dsh-bots/connector-outline` | `bot-connector-outline` | [Outline](rows/connector-outline/README.md)                                |
| `@loutres/dsh-bots/connector-redmine` | `bot-connector-redmine` | [Redmine](rows/connector-redmine/README.md)                                |
| `@loutres/dsh-bots/connector-mcp`     | `bot-connector-mcp`     | [MCP servers](rows/connector-mcp/README.md)                                |
| `@loutres/dsh-bots/vault-1password`   | `bot-vault-1password`   | [1Password](rows/vault-1password/README.md)                                |
| `@loutres/dsh-bots/vault-bitwarden`   | `bot-vault-bitwarden`   | [Bitwarden and Vaultwarden](rows/vault-bitwarden/README.md)                |

`@loutres/dsh-bots/mail` (with `./mail/imap`) is a library that the mail connectors use, not a row ([details](rows/mail/README.md)).

The row ids are the same as when each plugin was a package of its own (`@loutres/dsh-bot-vm` and so on, up to 0.5), so their settings stay.

## License

MIT, except `rows/connector-proton/proto/bridge.proto` (GPL-3.0-or-later); see [LICENSE](LICENSE).
