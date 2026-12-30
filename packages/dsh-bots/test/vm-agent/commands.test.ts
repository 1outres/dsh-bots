import type {
  BotEnvironment,
  BotEnvironmentCommand,
  BotEnvironmentCommandResult,
} from "@loutres/dsh-bot-core/capabilities"
import { describe, expect, it } from "vitest"
import { CommandError, readVmUser, run } from "../../src/vm-agent"

function vm(result: Partial<BotEnvironmentCommandResult> & { readonly text?: string }) {
  const commands: BotEnvironmentCommand[] = []
  const { text, ...rest } = result
  const unused = async () => {
    throw new Error("not used here")
  }
  const environment: BotEnvironment = {
    workspace: "/home/bot/workspace",
    async exec(command) {
      commands.push(command)
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: new TextEncoder().encode(text ?? ""),
        stdoutTruncated: false,
        stderr: "",
        ...rest,
      }
    },
    spawn: unused,
    readFile: unused,
    writeFile: unused,
  }
  return { environment, commands }
}

const { signal } = new AbortController()

describe("a command in the bot's VM", () => {
  it("runs with bounded time and output, and passes env and stdin only when given", async () => {
    const machine = vm({ text: "done" })
    expect(await run(machine.environment, ["true"], { signal })).toEqual({
      exitCode: 0,
      stdout: "done",
    })
    const stdin = new Uint8Array([1])
    await run(machine.environment, ["cat"], { signal, env: { A: "1" }, stdin })
    expect(machine.commands).toEqual([
      { argv: ["true"], timeoutMs: 60_000, maxOutputBytes: 65_536, signal },
      {
        argv: ["cat"],
        timeoutMs: 60_000,
        maxOutputBytes: 65_536,
        signal,
        env: { A: "1" },
        stdin,
      },
    ])
  })

  it("fails on an exit code that is not accepted, a signal and a timeout", async () => {
    const failed = vm({ exitCode: 3, stderr: "no such unit\n" })
    await expect(run(failed.environment, ["systemctl", "x"], { signal })).rejects.toThrow(
      "systemctl x failed (exit 3): no such unit",
    )
    expect(
      (await run(failed.environment, ["systemctl", "x"], { signal, accept: [0, 3] })).exitCode,
    ).toBe(3)
    const killed = vm({ exitCode: null, signal: "SIGKILL" })
    await expect(run(killed.environment, ["x"], { signal })).rejects.toThrow(
      "x failed (signal SIGKILL)",
    )
    const late = vm({ timedOut: true })
    await expect(run(late.environment, ["x"], { signal })).rejects.toBeInstanceOf(CommandError)
  })
})

describe("the bot's account in its VM", () => {
  it("is read from the VM", async () => {
    const { environment } = vm({ text: "1001\nbot\n/home/bot\n" })
    expect(await readVmUser(environment, signal)).toEqual({
      uid: 1001,
      name: "bot",
      home: "/home/bot",
    })
  })

  it("is refused when the answer is not an account", async () => {
    for (const text of [
      "",
      "x\nbot\n/home/bot\n",
      "1001\nBot;rm\n/home/bot\n",
      "1001\nbot\nhome\n",
    ]) {
      await expect(readVmUser(vm({ text }).environment, signal)).rejects.toThrow(
        /could not be read/,
      )
    }
  })
})
