# @loutres/dsh-bots/vm-agent

A library inside `@loutres/dsh-bots`, not a row. Paths below are relative to `packages/dsh-bots`: `src/` means `src/vm-agent/` and `test/` means `test/vm-agent/`.

The Host side parts that connectors share when they work inside a bot's VM. The desktop connector uses all of them, the browser connector uses the commands. It has one entry point, `src/index.ts`, and knows no connector: a connector gives its own agent and tool names, which appear in the errors the model reads.

- **Commands** (`src/commands.ts`): `run` runs one command in the bot's VM with a time and output limit and fails on an exit code that is not accepted; `readVmUser` reads the bot's account there.
- **Checks** (`src/check.ts`): `agentChecks(agent)` gives the checks for the shape and the limits of an agent's answers, which are untrusted input.
- **JSON-RPC** (`src/rpc.ts`): `createRpcClient` speaks newline-delimited JSON-RPC over a process's stdin and stdout. `callSecret` sends a login's value in the request's own `secret` member and wipes it after writing (design rules 61 and 64 apply here too).
- **Screenshots** (`src/image.ts`, `src/frame.ts`): `checkScreenshot` checks an image's format, size and length; `FrameMemory` keeps the latest screenshot, and `toScreen` and `toModel` map coordinates between its image and the screen.
