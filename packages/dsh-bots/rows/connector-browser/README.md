# @loutres/dsh-bots/connector-browser

A row of `@loutres/dsh-bots` (row id `bot-connector-browser`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-browser/`, `test/` means `test/connector-browser/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/connector-browser/`.

A connector of the connector platform (`browser`) that lets each bot drive the **Google Chrome on its VM's desktop** with [Playwright MCP](https://github.com/microsoft/playwright-mcp) running inside the VM: page snapshots, clicks and forms, screenshots, tabs, network and console. A person sees the same Chrome in the bot's **Desktop** panel and can take it over. Row id `bot-connector-browser`. Host only; it needs `@loutres/dsh-bot-core`, `@loutres/dsh-connectors`, a bot environment (`@loutres/dsh-bots/vm`) and the desktop connector (`@loutres/dsh-bots/connector-desktop`).

The platform keeps it off for every bot until a person enables it (or the bot was created with **Turn on the desktop and browser**). It `requires: { connectors: ["desktop"] }`: a bot turns it on only while the desktop is on, and the desktop off only after it; the platform keeps it `unavailable` while the desktop is off, missing or failed, `preparing` (stage `requirements`) while the desktop prepares, prepares it again whenever the desktop became ready again, and takes it out of ready (closing its server) whenever the desktop leaves ready. There is no headless browser and no other path.

## Who does what

| Part                                                                                                                                                                                                                                                                                       | Owner             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| Google Chrome: Google's apt source and key, the `google-chrome-stable` package, the resident user service `dsh-desktop-chrome` (own profile `~/.local/share/dsh-desktop/chrome`, DevTools on `127.0.0.1:9222`, `--force-renderer-accessibility`), every way of launching it routed into it | desktop connector |
| Playwright MCP (pinned, `/opt/dsh-browser/mcp`), its tools, attaching it to that Chrome over DevTools                                                                                                                                                                                      | this connector    |

Chrome is one per VM because a second Chrome on the same profile only hands its arguments to the first (`Opening in existing browser session`): whoever starts first decides whether DevTools is on. So the only owner is the desktop, which starts it as a user service with DevTools always on, and replaces `/usr/bin/google-chrome-stable` (`dpkg-divert`) with a script that starts that service and opens the arguments in it — the menu, `xdg-open`, `x-www-browser`, exo and `desktop_launch chrome` all end there. Chrome 136 and later refuse remote debugging on the default profile, hence the own profile. Closing Chrome's last window restarts it (`Restart=always`).

## What runs where

- **Host**: the connector definition, the platform's MCP client (`@loutres/dsh-connectors/mcp`), and the tools. It reaches the VM only through the bot environment capability (`bot.environment`: `exec`, `spawn`, `writeFile`, `sudo -n` to install); no Playwright and no browser on the Host.
- **VM**: Playwright MCP, started per bot by the connector's resident resource with `spawn` (`node /opt/dsh-browser/mcp/node_modules/@playwright/mcp/cli.js --caps vision,pdf --no-webmcp --cdp-endpoint http://127.0.0.1:9222 --codegen none --file-paths absolute --output-dir ~/.cache/dsh-browser/output --output-max-size 268435456`) and spoken to over its stdio. It runs as the bot's user in the workspace, so file uploads and saved files are the VM's. Chrome is the desktop's service, so tabs and cookies outlive the server: when the server ends (killed, the SSH channel dropped), the connector opens a new one at the next call and that call's result starts with a note that earlier element refs are gone; the earlier call is not repeated.

Everything the server answers is untrusted (the bot is root in the VM): lines are bounded (48 MiB), every message is checked by the platform MCP client (`@loutres/dsh-connectors/mcp`), images must be PNG, JPEG or WebP in base64 under 16 MiB before `caller.admitImage`.

## Preparation

One idempotent path (`src/host/preparation.ts`): read the account → compare `/opt/dsh-browser/mcp/npm-shrinkwrap.json` with `vm/mcp/npm-shrinkwrap.json` and, if it differs (a VM installed with an earlier `package-lock.json` has none), run `vm/install-mcp.sh` (`npm ci --omit=dev --ignore-scripts`, then swap the directory in) → compare each installed login helper in `/opt/dsh-browser/helper` with `vm/helper/` and, if one differs, run `vm/install-helper.sh` → ask `http://127.0.0.1:9222/json/version` and require `Chrome/<version>` → start the server and require its `tools/list` to equal the generated tools exactly (names, descriptions, schemas, annotations). There is nothing to stop when it is turned off: the platform closes the server; Chrome stays the desktop's.

The bot base image runs the same `vm/install-mcp.sh` with the same shrinkwrap (`infra/vm/build-base-image.sh`), so a new VM installs nothing; `test/base-image.test.ts` checks that.

## Tools

Generated, not written: `scripts/connector-browser/generate-tools.mjs` lists the tools of the pinned `@playwright/mcp` (`rows/connector-browser/vm/mcp/package.json`, the same version as the devDependency) with `--caps vision,pdf --no-webmcp` and writes `src/connector-browser/generated/playwright-mcp.json`; it also refreshes `vm/mcp/npm-shrinkwrap.json` (a shrinkwrap rather than a `package-lock.json`, which `pnpm pack` leaves out; `npm ci` installs from either). To move to another version: change both versions, `pnpm install`, `pnpm --filter @loutres/dsh-bots generate:browser-tools`, `pnpm test`.

From that file (`src/host/catalog.ts`, `src/host/tools.ts`):

- every tool `browser_<x>` becomes the connector's `<x>` (the platform names it `browser_<x>` again), with the upstream description;
- `browser_close` and `browser_install` are not offered (closing would close the person's Chrome; Chrome is the desktop's); `browser_run_code_unsafe` is **disallow** (arbitrary code in the server's process); all others **allow**;
- `readOnly` is the upstream `readOnlyHint` (snapshot, find, take_screenshot, console_messages, network_requests, network_request, pdf_save, wait_for): only those run while a person operates the desktop; every other tool fails with `USER_IN_CONTROL` (the platform checks it from the desktop's status `operatedBy`);
- the schema is the upstream JSON Schema converted to DSH's subset (`src/host/schema.ts`: `$schema` and `propertyNames: string` dropped, `anyOf` with branches of different types as `oneOf`, `minimum`/`maximum` and typed `additionalProperties` moved into the description; an unknown keyword fails the build's tests). It only loosens: the server checks every call against its own schema;
- `maxResultChars` 128 000 (snapshots), `exclusive: "page"` (the server does not queue calls; one call per bot at a time), a call times out after 180 s.

| Tool                                                                                                                                                                                                                                                          | Default     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| browser_navigate / navigate_back / wait_for / snapshot / find / take_screenshot / console_messages / network_requests / network_request                                                                                                                       | allow       |
| browser_click / type / fill_form / press_key / select_option / hover / drag / handle_dialog / file_upload / drop / tabs / resize / emulate_media / evaluate / pdf_save / mouse_move_xy / mouse_click_xy / mouse_drag_xy / mouse_down / mouse_up / mouse_wheel | allow       |
| browser_press_keys / type_keys                                                                                                                                                                                                                                | allow       |
| browser_run_code_unsafe                                                                                                                                                                                                                                       | disallow    |
| browser_close / browser_install                                                                                                                                                                                                                               | not offered |

The two key tools are this connector's own (`src/host/keys/`), not Playwright MCP's. Playwright takes key names from its US layout only, so `browser_press_key` refused `IntlRo`, `IntlYen`, `Lang1` and `Lang2`, and a JIS guest console could not be sent `\` `_` `|` (fb-6aa3b44bd602). `browser_press_keys { layout, keys }` takes 1 to 64 keys, each `(modifier+)*code` with Shift, Control, Alt or Meta once and a W3C UI Events code of the layout; `browser_type_keys { layout, text }` takes up to 1000 characters (`\n` is Enter, `\t` is Tab). Both take the guest's layout (`us` or `jis`), resolve every key or character on the Host (`src/host/keys/layouts.ts`, whose values are what Chrome on Linux with that XKB layout reports), and have the helper `dsh-browser-keys` send the events with `Input.dispatchKeyEvent` (real key events, never `Input.insertText`). Both are `allow` and exclusive on `page`; one character without a key fails the whole call and nothing is sent.

Action results carry the page's snapshot as a file link (`~/.cache/dsh-browser/output/page-….yml`, readable with the bot's file tools); `browser_snapshot` returns it inline. Screenshots are images for the calling model; an approved action (a tool someone set to ask) has no caller, so its images are left out and the text says so.

Do not sign the bot's Chrome in to anyone's personal accounts: it would hand the account to the bot without any approval.

## Logins (password manager)

Two tools fill the bot's logins (docs/specs/bot-vaults.md §8) without the model, Playwright MCP or any log seeing a value. Both are `vault: true`, allow by default and exclusive on `page`:

| Tool                                                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| browser_fill_credential `{ credential, field, ref, submit? }` | Types the username, password or current one-time code of a login into the element of `ref`. Playwright MCP only marks the element; the helper `dsh-browser-fill` finds the mark over DevTools in every frame, takes the frame's origin as Chrome reports it, the login's sites are checked against that origin, and the value goes on the helper's stdin as bytes, then `Input.insertText` after the origin is checked again. A password goes only into a password field. The result says only what was filled where. |
| browser_use_passkey `{ credential }`                          | Offers the login's passkey to the current tab for 60 seconds through a WebAuthn virtual authenticator of the helper `dsh-browser-passkey` (kept with the connector's resident resource); it goes away once used, when the tab leaves the origin or at the next call. A login without a passkey (1Password) fails plainly.                                                                                                                                                                                             |

The helpers are `vm/helper/*.mjs` (no dependencies, their own WebSocket so that a value is never a JS string), installed as root into `/opt/dsh-browser/helper` by the preparation and the base image (`vm/install-helper.sh`). They print closed codes only. Chrome's saving and filling of passwords is turned off by the desktop connector's managed policy.

## Development

Tests run without a VM (`pnpm test`): a fake MCP server answers from the generated file.
