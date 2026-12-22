import { describe, expect, it } from "vitest"
import type { FeedState } from "../src/client/remote-feed"
import { headerState, sessionName } from "../src/client/shell/header-state"
import type { BotEnvironmentView } from "../src/shared/environment"

const vm = (application: BotEnvironmentView["application"]): FeedState<BotEnvironmentView> => ({
  status: "ready",
  value: {
    botId: "x",
    capacity: { status: "unavailable", reason: "none" },
    needs: [],
    application,
    notices: [],
  },
})
const LOADING: FeedState<BotEnvironmentView> = { status: "loading" }

describe("headerState", () => {
  it("says nothing while the bot is idle", () => {
    expect(headerState({ running: false, error: undefined, vm: LOADING })).toBeUndefined()
    expect(
      headerState({ running: false, error: undefined, vm: vm({ state: "applied" }) }),
    ).toBeUndefined()
    expect(
      headerState({ running: false, error: undefined, vm: vm({ state: "unread", reason: "r" }) }),
    ).toBeUndefined()
  })

  it("shows working while the session runs", () => {
    expect(headerState({ running: true, error: undefined, vm: LOADING })?.kind).toBe("working")
  })

  it("puts an error before everything and a VM problem before working", () => {
    const failed = vm({ state: "failed", reason: "boom" })
    expect(headerState({ running: true, error: "no VM", vm: failed })?.kind).toBe("error")
    expect(headerState({ running: true, error: undefined, vm: failed })?.kind).toBe("vm-failed")
    expect(
      headerState({ running: true, error: undefined, vm: vm({ state: "applying" }) })?.kind,
    ).toBe("vm-applying")
  })
})

describe("sessionName", () => {
  it("names the Main when its title is the bot's name, and hides a copy of the name elsewhere", () => {
    expect(sessionName("Haru", "Haru", true, "Main")).toBe("Main")
    expect(sessionName("Haru", "Haru", false, "Main")).toBeUndefined()
    expect(sessionName("Plan", "Haru", false, "Main")).toBe("Plan")
    expect(sessionName(undefined, "Haru", true, "Main")).toBeUndefined()
  })
})
