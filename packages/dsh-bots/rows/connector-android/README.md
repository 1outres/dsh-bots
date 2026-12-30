# @loutres/dsh-bots/connector-android

A row of `@loutres/dsh-bots` (row id `bot-connector-android`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-android/`, `test/` means `test/connector-android/`, and the files it ships (`vm/`, `locale/`, `icon.svg`) are in `rows/connector-android/`.

A connector of the connector platform (`android`) that gives a bot an Android emulator with Google Play in its own VM. The bot reads the screen as elements and operates it with touch and keys. It needs `@loutres/dsh-bot-core`, `@loutres/dsh-connectors` and a bot environment (`@loutres/dsh-bots/vm`), and no other connector.

**Not yet run in a real VM.** The unit tests fake adb, systemd and the emulator. The values marked _unmeasured_ below are first guesses.

## Before turning it on

The platform keeps it off until a person adds it in the bot's Connectors page and turns it on. It is not part of the workstation choice for new bots, because it needs more than their default VM.

- **License.** The emulator and its system image are parts of Google's Android SDK ([terms](https://developer.android.com/studio/terms)). The setting `accept_sdk_license` is off by default and the bot can never change it. While it is off, the preparation downloads nothing and fails; if the connector was prepared before, it stops the emulator and the agent first and keeps the data. The terms allow the SDK for developing applications and forbid redistributing it, so the owner decides whether the use is allowed, and the SDK is never part of the published base image.
- **KVM.** The VM must have `/dev/kvm`, so the VM host must give it nested virtualization. Without it the preparation fails; there is no software emulation. Proxmox VE does not give it to VMs by default. Nested virtualization lets a bot, which is root in its VM, reach more of the host's kernel: keep the host's kernel patched (for example against CVE-2026-53359).
- **VM size.** At least 4 vCPU, 8 GiB of memory and a 32 GiB workspace (_unmeasured_), registered with `bot.registerConnectorMinimum`.

## What runs where

- **Host**: the definition, the tools and a thin client. The tools know only `AndroidDevice` (`src/host/device/contract.ts`); `src/host/agent/` implements it over the agent's JSON-RPC and checks every answer's shape and limits.
- **VM**: two systemd user services. `dsh-android-agent` (`vm/agent/`, Python's standard library only) always runs, on `$XDG_RUNTIME_DIR/dsh-android-agent/agent.sock` (0600). `dsh-android-emulator` never starts at boot: the agent starts it when a call needs Android.

| What                       | Where                              | Kept                                                            |
| -------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| SDK, emulator, image       | `/opt/dsh-android/sdk`             | on the root disk; downloaded again after the VM is made again   |
| Device, its data, adb keys | `/home/bot/workspace/.dsh-android` | on the workspace volume; stays when the connector is turned off |
| Environment of the units   | `/etc/dsh-android/android.env`     | written by every preparation                                    |

The device is not in the home folder, because the VM plugin packs the home folder into a tar file when it makes a VM again.

The bot has root in its VM, so it could also call adb there; the tools are the supported way, not a barrier. The emulator's ports listen on the VM's loopback.

## Preparation

One path that can run again (`src/host/vm/preparation.ts`): check the agreement → read the account → check `/dev/kvm` → stop the emulator if its files or the SDK will change → install the agent, scripts, units and a udev rule that gives the bot's user `/dev/kvm` → install missing Debian packages → download the missing archives of `src/host/emulator/release.ts` (one `sdk-install` at a time, by a lock) → make an adb key and the device if there are none → `emulator -accel-check` → restart the agent and ask its `status`. It does not start Android, so `ready` means that Android can be started.

The archives are pinned by version and by the SHA-1 that Google's repository publishes (it publishes no SHA-256). An existing device is never written again: a change of `BOT_PROFILE` or of the image affects new devices only.

Turning the connector off stops the emulator (`vm/bin/emulator-stop`: it powers Android off, and ends the emulator with `emu kill` when that fails or takes over 20 seconds), then the agent. Nothing is removed.

## Tools

All `allow`, in every session of the bot. All but `android_status` are `exclusive: "screen"` and start Android when it is stopped, waiting up to 10 minutes (_unmeasured_); the result then says that it was started.

| Tool                 | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `android_status`     | stopped, booting or running; version, screen size, the app in front. Starts nothing |
| `android_tree`       | The screen's elements as lines `[id] role "name" text=… id=… states`; start here    |
| `android_find`       | Elements by role, name, text, resource id, states                                   |
| `android_tap`        | Tap or long-press an element's centre, or a point of the latest screenshot          |
| `android_swipe`      | Scroll or drag between two such points                                              |
| `android_type`       | Printable ASCII, at most 50 line breaks, into the focused field                     |
| `android_key`        | back, home, recents, enter, wake and other keys                                     |
| `android_screenshot` | The whole screen as an image                                                        |
| `android_launch`     | Open an app by its package name                                                     |
| `android_install`    | Install or update one `.apk` of the workspace                                       |

Element ids hold a random part made when the agent starts, and their numbers never start again while it runs, so an old id never names another element. An element id is tapped only while the same element is at the same place; the agent reads the screen again first and otherwise fails with `stale_element`. A screen that keeps moving cannot be read (`ui_not_idle`), and text beyond ASCII cannot be typed (`unsupported_text`); there is no silent substitute.

Every call has a time limit in the agent (`limits.py`), counted from when the request arrived and checked before each command, and shorter than what the Host waits. A call the Host cancels goes on until it is done or its time is over.

## Adding settings of the device

`EmulatorProfile` (`src/host/emulator/profile.ts`) is the one place for the image, the screen, cores, memory and storage of the device; `avdConfig` turns it into `config.ini`. Images with Google Play are signed with a release key and give no root.

## Development

`vm/` is installed as it is; `test/files.test.ts` checks that every file there has a place. `test/agent/` holds the agent's Python tests, which `test/agent.test.ts` runs with `python3`.
