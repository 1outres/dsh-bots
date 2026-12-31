import { describe, expect, it } from "vitest"
import type { SessionAction } from "../src/host/managed/actions"
import { openManagedCall } from "../src/host/managed/call"
import type { BotManagedSession, BotManagedTarget } from "../src/shared/managed-sessions"

const WORKSPACE = { kind: "workspace", workspaceId: "w1" } as const
const START = { kind: "start", title: "t", instruction: "i" } as const

function callOn(target: BotManagedTarget, refusal: string | undefined) {
  const entered: string[] = []
  const session: BotManagedSession = {
    botId: "a",
    sessionId: "s1",
    target,
    answerer: "main",
    origin: "main",
    since: 1,
  }
  const call = openManagedCall(
    {
      sessions: { require: () => session },
      gate: {
        listing: () => {
          throw new Error("the test lists nothing")
        },
        async enter({ target: entering }) {
          entered.push(entering.kind)
          return { release: () => {} }
        },
      },
      hostTrafficRefusal: () => refusal,
    },
    { botId: "a", mainSessionId: "m", signal: new AbortController().signal },
  )
  return { call, entered }
}

const RUNNING: readonly SessionAction[] = [
  { kind: "send", message: "x", mode: "queue" },
  { kind: "continue" },
  { kind: "answer", interactionId: "i" },
  { kind: "fork", title: "f" },
  { kind: "command", line: "/x" },
]

describe("DSH workspace sessions of a bot behind an exit", () => {
  it("do not start, and are not even asked for", async () => {
    const { call, entered } = callOn(WORKSPACE, "the bot uses a VPN exit")
    await expect(call.start(WORKSPACE, START)).rejects.toThrow(/DSH Host.*VPN/)
    expect(entered).toEqual([])
  })

  it.each(RUNNING)("do not go on with $kind", async (action) => {
    const { call, entered } = callOn(WORKSPACE, "the bot uses a VPN exit")
    await expect(call.session("s1", action)).rejects.toThrow(/VPN/)
    expect(entered).toEqual([])
  })

  it.each(["read", "stop", "release", "archive"] as const)("still allow %s", async (kind) => {
    const { call, entered } = callOn(WORKSPACE, "the bot uses a VPN exit")
    await call.session("s1", { kind })
    expect(entered).toEqual(["session"])
  })

  it("leave the bot's own sessions alone, and the direct route too", async () => {
    const own = callOn({ kind: "bot" }, "the bot uses a VPN exit")
    await own.call.start({ kind: "bot" }, START)
    await own.call.session("s1", { kind: "continue" })
    const direct = callOn(WORKSPACE, undefined)
    await direct.call.start(WORKSPACE, START)
    await direct.call.session("s1", { kind: "continue" })
    expect(direct.entered).toEqual(["new", "session"])
  })
})
