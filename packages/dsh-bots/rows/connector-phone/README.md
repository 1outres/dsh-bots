# @loutres/dsh-bots/connector-phone

A row of `@loutres/dsh-bots` (row id `bot-connector-phone`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-phone/`, `test/` means `test/connector-phone/`, and the files it ships (`agent/`, `locale/`, `icon.svg`) are in `rows/connector-phone/`.

A connector of the connector platform (`phone`) that lends real Android phones to bots. The phones hang on the DSH Host by USB, not on a bot's VM. The design and the first steps with a real phone are in [docs/specs/bot-phone.md](../../../../docs/specs/bot-phone.md) (Japanese).

**Not yet run with a real phone.** The unit tests use a fake adb. The agent's own commands ran against the emulator of the `android` connector (Android 16, 2026-12-30): inspection, mark, going offline and online, a second saved network, a SIM, turning off in the middle of a long input, the end of DSH, a phone removed from the settings, waking the screen, tree and screenshot.

**A bot with a VPN exit gets a phone only when DSH could connect it to the gateway of that exit and check it**: the network `dshp-<vlan>` on the VM host, and the address and gateway the phone got. Lend it only to a bot you trust: the check finds a phone that left the VPN, it does not keep a bot from trying. The panel warns about restrictions the phone does not have; they are not required. For a bot on the usual line, the owner confirms the VLAN and nothing checks what is behind it. Read the conditions in the design (§6) first: DSH sets up no tunnel, and cannot see another router on the VLAN before the phone is online.

## Settings of the row

| Setting  | Meaning                                                                                                                                                              |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adb`    | The adb program on the Host. Default `adb`                                                                                                                           |
| `python` | Python 3.11 or later on the Host, with Pillow for the panel. Default `python3`                                                                                       |
| `phones` | The phones: `id` (never change it), `serial` (of `adb devices`), `model`, `ssid` and `vlan`, each own, and `mac`: the Wi-Fi MAC in lower case, needed for a VPN exit |

The settings hold what is fixed about a phone. Who has it is state, in the storage domain `dsh_bot_phone`. A phone removed from the settings keeps its record.

## What runs where

- **Pool** (`src/host/pool/`): `state.ts` is the state machine and does nothing else; `store.ts` applies one event at a time and stores the whole pool in one record.
- **Route** (`src/host/route.ts`): the way out of a phone. It asks `bot.exitPhones()` for the exit of the bot and judges what the phone reports.
- **Desk** (`src/host/desk.ts`): carries out the owner's commands and the bots' calls.
- **Keeper** (`src/host/keeper.ts`): brings each phone's network to what the pool says. It checks before and after every call and every 30 seconds, and closes at once, ending a running call, when the connector goes off, the phone is released, DSH ends or the settings change. DSH kills itself 5 seconds after it begins to stop, so the keeper then sends the command to go offline before anything else and gives up after 4 seconds.
- **Agents** (`src/host/device/`, `agent/`): two Python processes on the Host for each phone, one for control and one for the bot's calls, with the shared agent of [android-device](../android-device/README.md). They speak JSON-RPC over their standard input and output only, so nothing listens on a port. adb's own server is the Host's and listens on 127.0.0.1:5037, where every local user of the Host can reach it.
- **Panel** (`src/client/`): two tabs in the Phone panel of every bot that has the connector on. **Screen** shows the bot's phone in still pictures while it is lent, routed and online, and otherwise why not, and lets a person take over and operate it as in the [Android panel](../connector-android/README.md). **Manage phones** is the pool with the owner's commands.

The bot's VM gets neither USB nor adb. Installing an app copies the `.apk` from the VM into a private temporary folder of the Host.

## Tools

All `allow` except `phone_request`, `phone_install` and `phone_clipboard_get`, which ask the owner every time, in every session of the bot. The clipboard can hold a password or a code that a person copied while they operated, and not every app marks those as sensitive; it is not read at all while a person operates. That is no complete protection, since the bot can paste into a field and read the screen: copy something harmless before you hand the phone back. An `.apk` that changed after the approval is refused. The tools that operate the phone are those of the `android` connector with the prefix `phone_`: tree, find, tap, swipe, type, key, clipboard_get, clipboard_set, screenshot, launch, install and request_handoff. No tool takes a phone as an argument.

| Tool            | What it does                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `phone_status`  | none, waiting, being_prepared, assigned, released or out_of_service; whether the phone can be used and why |
| `phone_request` | Asks the owner for a phone (`ask`). Refused at once when the bot has one or already waits                  |
| `phone_release` | Gives the phone back. Its data stays until it goes to another bot                                          |

## Development

`test/agent/` holds the agent's Python tests, which `test/agent.test.ts` runs with `python3`. `test/hub.test.ts` runs the connector on the real connector platform with a fake phone.
