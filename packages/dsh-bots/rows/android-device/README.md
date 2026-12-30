# @loutres/dsh-bots/android-device

A library inside `@loutres/dsh-bots`, not a row. Paths below are relative to `packages/dsh-bots`: `src/` means `src/android-device/`, `rows/` means `rows/android-device/` and `test/` means `test/android-device/`.

What the connectors for Android devices share: the `android` connector (an emulator in the bot's VM) and the `phone` connector (a real phone on the DSH Host).

- **Contract** (`src/contract.ts`): `AndroidDevice`, what a tool may ask of a device. `src/protocol.ts` and `src/client.ts` implement it over the agent's JSON-RPC and check every answer.
- **Tools** (`src/tools/`): `deviceTools` makes tree, find, tap, swipe, type, key, screenshot, launch and install. A connector gives a `DeviceWording` (the names the model reads), how an .apk reaches the device, and its own `status` tool. An element id begins with six random characters of the agent that gave it, so an id of one device is `stale_element` on another.
- **Agent** (`rows/agent/dsh_android_device/`, Python without packages): reads and operates one adb serial. A connector adds a `power` object with `state()` and `start(wait_ms)`, and serves it over a Unix socket (`serve`) or its standard input and output (`converse`).
