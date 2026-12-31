# @loutres/dsh-bots/connector-android

A row of `@loutres/dsh-bots` (row id `bot-connector-android`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-android/`, `test/` means `test/connector-android/`, and the files it ships (`vm/`, `locale/`, `icon.svg`) are in `rows/connector-android/`.

A connector of the connector platform (`android`) that gives a bot an Android emulator with Google Play in its own VM. The bot reads the screen as elements and operates it with touch and keys. It needs `@loutres/dsh-bot-core`, `@loutres/dsh-connectors` and a bot environment (`@loutres/dsh-bots/vm`), and no other connector.

Measured on 2026-12-30 in one Debian 13 VM (4 vCPU of a Xeon E5-2680 v4, 8 GiB, nested KVM on Incus), without the bot base image, a Google account or a long run; the numbers below are from there.

## Before turning it on

The platform keeps it off until a person adds it in the bot's Connectors page and turns it on. It is not part of the workstation choice for new bots, because it needs more than their default VM.

- **License.** The emulator and its system image are parts of Google's Android SDK ([terms](https://developer.android.com/studio/terms)). The setting `accept_sdk_license` is off by default and the bot can never change it. While it is off, the preparation downloads nothing and fails; if the connector was prepared before, it stops the emulator and the agent first and keeps the data. The terms allow the SDK for developing applications and forbid redistributing it, so the owner decides whether the use is allowed, and the SDK is never part of the published base image.
- **KVM.** The VM must have `/dev/kvm`, so the VM host must give it nested virtualization. Without it the preparation fails; there is no software emulation. Proxmox VE does not give it to VMs by default. Nested virtualization lets a bot, which is root in its VM, reach more of the host's kernel: keep the host's kernel patched (for example against CVE-2026-53359).
- **VM size.** At least 4 vCPU, 8 GiB of memory and a 32 GiB workspace, registered with `bot.registerConnectorMinimum`. The emulator holds 3.2 to 3.4 GiB. With the desktop connector beside it (LibreOffice, four pages in its Chrome, and Chrome and Google Play in Android) 2.8 GiB of 8 stayed available; give a bot that uses both heavily 12 GiB. Moving pictures are drawn by the CPU and take all 4 vCPU. The SDK takes 3.2 GB of the root disk, 5 GB while it is installed, and the device's data can grow to 8 GiB.

## What runs where

- **Host**: the definition, the tools and a thin client. The tools, their contract `AndroidDevice` and the checked JSON-RPC client are in [android-device](../android-device/README.md), which the `phone` connector shares; `android_status` and the connection to the agent are here.
- **VM**: two systemd user services. `dsh-android-agent` (the shared agent of `rows/android-device/agent/` with the emulator's part in `vm/agent/`, Python's standard library only) always runs, on `$XDG_RUNTIME_DIR/dsh-android-agent/agent.sock` (0600). `dsh-android-emulator` never starts at boot: the agent starts it when a call needs Android.

| What                       | Where                              | Kept                                                            |
| -------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| SDK, emulator, image       | `/opt/dsh-android/sdk`             | on the root disk; downloaded again after the VM is made again   |
| Device, its data, adb keys | `/home/bot/workspace/.dsh-android` | on the workspace volume; stays when the connector is turned off |
| Environment of the units   | `/etc/dsh-android/android.env`     | written by every preparation                                    |

The device is not in the home folder, because the VM plugin packs the home folder into a tar file when it makes a VM again.

The bot has root in its VM, so it could also call adb there; the tools are the supported way, not a barrier. The TCP ports of the emulator, `netsimd` and adb listen on the VM's loopback; the three also open UDP sockets on all addresses, adb's on port 5353 (mDNS) among them.

## Preparation

One path that can run again (`src/host/vm/preparation.ts`): check the agreement → read the account → check `/dev/kvm` → check that a device that exists still has its adb key → stop the emulator if its files or the SDK will change or there is no device → install the agent, scripts, units and a udev rule that gives the bot's user `/dev/kvm` → install missing Debian packages → download the missing archives of `src/host/emulator/release.ts` (one `sdk-install` at a time, by a lock) → make an adb key and the device if there are none → `emulator -accel-check` → restart the agent and ask its `status`. It does not start Android, so `ready` means that Android can be started.

The archives are pinned by version and by the SHA-1 that Google's repository publishes (it publishes no SHA-256). An existing device is never written again: a change of `BOT_PROFILE` or of the image affects new devices only.

Android learns the adb key only when the device starts for the first time. When the key is gone and the device is not, the preparation fails and makes no new key: put `home/.android/adbkey` back, or move `avd` away to get a new, empty device; the next try of the preparation does the rest. A wrong key fails with `device_unauthorized`, once Android refused it three times in a row.

Turning the connector off stops the emulator (`vm/bin/emulator-stop`: it powers Android off, and ends the emulator with `emu kill` when that fails or takes over 20 seconds), then the agent. Nothing is removed. When the VM stops, the emulator stops before the agent for the same reason.

## Tools

All `allow`, in every session of the bot. All but `android_status` and `android_request_handoff` are `exclusive: "screen"`; all but `android_status` start Android when it is stopped, waiting up to 10 minutes (measured: 135 to 200 s the first time, then 35 to 150 s); the result then says that it was started.

| Tool                      | What it does                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `android_status`          | stopped, booting or running; version, screen size, the app in front. Starts nothing |
| `android_tree`            | The screen's elements as lines `[id] role "name" text=… id=… states`; start here    |
| `android_find`            | Elements by role, name, text, resource id, states                                   |
| `android_tap`             | Tap or long-press an element's centre, or a point of the latest screenshot          |
| `android_swipe`           | Scroll or drag between two such points                                              |
| `android_type`            | Any text into the focused text field, confirmed by reading it back                  |
| `android_key`             | back, home, recents, enter, wake and other keys                                     |
| `android_clipboard_get`   | The clipboard as text, at most 20,000 characters                                    |
| `android_clipboard_set`   | Put at most 100,000 characters on the clipboard                                     |
| `android_screenshot`      | The whole screen as an image                                                        |
| `android_launch`          | Open an app by its package name                                                     |
| `android_install`         | Install or update one `.apk` of the workspace                                       |
| `android_request_handoff` | Ask a person to take over, and wait until they hand back (10 minutes, at most 30)   |

Element ids hold a random part made when the agent starts, and their numbers never start again while it runs, so an old id never names another element. An element id is tapped only while the same element is at the same place; the agent reads the screen again first and otherwise fails with `stale_element`. A screen that keeps moving can be read. After Chrome came back to the front, its page can be missing from the answer, also in Android's own `uiautomator`; one tap on the page brings it back.

`android_type` takes at most 2,000 characters and 50 line breaks, in any language, and puts them in at the caret in one step (0.8 to 3.5 seconds on the VM named above, also for 1,983 Japanese characters). It succeeds only when the field then holds exactly the expected text; otherwise it fails with `text_unconfirmed`, also when the app itself changes what is typed. A line break is a character in a field of many lines and Enter in a field of one line, where the lines go in one by one and an error in a later line says how many went in before it. A password is compared by its number of dots, or by the text where the app shows it to the helper, as Chrome does; `android_tree` never shows it. A password field that is not empty is refused (`password_not_empty`) unless `replace` is true. Nothing is sent without a focused text field (`no_text_field`), as in games and terminals that draw their own.

Rich editors of web pages (`contenteditable`, with or without a role) and `<textarea>` get the text by pasting, so the page knows of it and formatting around the caret stays; `replace` drops what was there with its formatting. The clipboard holds the text for a moment, marked as sensitive, and then what it held before. When that cannot be put back the clipboard is empty, and the result says so; after `text_unconfirmed` it is empty as well. When an editor arranges spaces or line breaks in another way the result says so. When what it showed before is gone the call ends with `text_unconfirmed`; that is also so for a placeholder that the page draws only with CSS, since nothing tells it from a draft. On the VM named above Lexical, Quill, Slate and plain editors took Japanese, emoji and several lines. Some editors, above all ProseMirror and now and then Slate and Lexical, get the text, but Chrome goes on answering with the old one until they lose the focus: the call then ends with `text_unconfirmed`, and only a screenshot shows whether the text is there.

`how: "keys"` is for games and terminals that draw their own fields: at most 100 characters of ASCII go as key presses to whatever has the focus, at 0.3 to 0.4 seconds each, and nothing confirms them. The panel does not offer it.

Every call has a time limit in the shared agent (`limits.py`), counted from when the request arrived and checked before each command, and shorter than what the Host waits. A call the Host cancels goes on until it is done or its time is over.

## Panel

The Android panel shows the screen while it is open, a picture about every 1.5 seconds, and every three while nothing changes. Opening it never starts Android; a button does. A person takes over there, taps, swipes, presses keys and sends text (with the limits of `android_type`), and hands back; closing the panel hands back too, looking at another browser tab does not. Meanwhile the tools that change the screen fail with `USER_IN_CONTROL`, and the bot can still read it. On the VM named above a take during `android_type` took up to 1.7 seconds, because a text that was already sent gets a moment to arrive; a take during a swipe waits for its end, 11 seconds for the longest. A picture that is late takes no taps, only keys and text. On the VM named above the first picture came after 2.2 seconds and each one took about 0.2 seconds, and 20 readings of the screen in a row went on as fast as without the panel (0.1 seconds each). The helper that takes them needs about 140 MB of Android's memory, and ends a minute after the last picture. Where an app forbids pictures, such as Android's own password screens, the picture is black in part or whole and the panel lists the elements of the screen instead; taking over, tapping, keys and text work as elsewhere. After such a screen turned the list can be missing for some seconds. `android_screenshot` is black there: use `android_tree`.

## Adding settings of the device

`EmulatorProfile` (`src/host/emulator/profile.ts`) is the one place for the image, the screen, cores, memory and storage of the device; `avdConfig` turns it into `config.ini`. Images with Google Play are signed with a release key and give no root.

## Development

`vm/` and the shared agent are installed as they are; `test/files.test.ts` checks that every file has a place. `test/agent/` holds the Python tests of the emulator's part, which `test/agent.test.ts` runs with `python3`; those of the shared agent are in `test/android-device/`.
