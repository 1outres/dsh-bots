import type { BotEnvironment, BotEnvironmentProcess } from "@loutres/dsh-bot-core/capabilities"
import { describe, expect, it } from "vitest"
import { DesktopControl } from "../../src/connector-desktop/host/control"
import { desktopAttachment } from "../../src/connector-desktop/host/session"
import { contextOf, recordingEnvironment, VAULT_KIT } from "./support"

function agentProcess(lines: readonly string[], keepOpen: boolean): BotEnvironmentProcess {
  let stop = () => {}
  const stopped = new Promise<void>((resolve) => {
    stop = resolve
  })
  return {
    stdin: { async write() {}, async end() {} },
    stdout: {
      async *[Symbol.asyncIterator]() {
        for (const line of lines) yield new TextEncoder().encode(`${line}\n`)
        if (keepOpen) await stopped
      },
    },
    stderr: () => "",
    done: stopped.then(() => ({ exitCode: 0, signal: null })),
    terminate: () => stop(),
  }
}

function open(lines: readonly string[], keepOpen = false) {
  const { environment } = recordingEnvironment(() => ({ stdoutText: "1001\nbot\n/home/bot\n" }))
  const withAgent: BotEnvironment = {
    ...environment,
    spawn: async () => agentProcess(lines, keepOpen),
  }
  return desktopAttachment({
    control: new DesktopControl(() => 0),
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: VAULT_KIT,
  }).open(contextOf(withAgent))
}

const reply = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, result })

describe("the connection to the desktop agent", () => {
  it("names the desktop agent when it is not reachable", async () => {
    await expect(open([])).rejects.toThrow(
      "the desktop agent is not reachable: the connection ended",
    )
  })

  it("names the desktop agent when it answers something unexpected", async () => {
    await expect(open([reply({ screen: null })], true)).rejects.toThrow(
      "the desktop agent answered something unexpected: status.screen is not an object",
    )
    await expect(open(['{"id":"1"}'])).rejects.toThrow(
      "the desktop agent answered something unexpected: reply.id is not an integer",
    )
  })

  it("asks for desktop_screenshot before coordinates are used", async () => {
    const status = { screen: { width: 1280, height: 1024 }, windows: [], focus: null }
    const attachment = await open([reply(status)], true)
    expect(() => attachment.value.frames.require()).toThrow(
      "SCREENSHOT_REQUIRED: no screenshot was taken on this connection; take desktop_screenshot and use its coordinates, or target an element id",
    )
    await attachment.dispose()
  })
})
