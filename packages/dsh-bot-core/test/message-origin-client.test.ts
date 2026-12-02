import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en, ja } from "../src/client/i18n"
import { approvalButtonsOf } from "../src/client/interactions/approval-buttons"
import { MessageOrigin, messageBotOf } from "../src/client/message-origin"
import type { BotsState } from "../src/client/session-classification"
import { bot, translateWith, value } from "./support/client"

const ready = (names: Record<string, string>): BotsState => ({
  status: "ready",
  snapshot: {
    bots: Object.entries(names).map(([id, name]) => ({ ...bot(id, `m-${id}`), name })),
    pending: [],
    preparingSessionIds: [],
  },
})

describe("the line above a bot's message", () => {
  it("is chosen for a user message a bot sent through its principal only", () => {
    const principal = (via: string) => ({ kind: "dsh-bot", botId: "a", via })
    expect(
      messageBotOf({ kind: "user", source: { kind: "user", principal: principal("main") } }),
    ).toBe("a")
    expect(
      messageBotOf({ kind: "user", source: { kind: "user", principal: principal("peer") } }),
    ).toBe("a")
    expect(
      messageBotOf({ kind: "steering", source: { kind: "user", principal: principal("main") } }),
    ).toBeNull()
    expect(messageBotOf({ kind: "user", source: { kind: "user" } })).toBeNull()
    expect(
      messageBotOf({ kind: "user", source: { kind: "user", principal: { kind: "share-viewer" } } }),
    ).toBeNull()
    expect(
      messageBotOf({ kind: "user", source: { kind: "retry", principal: principal("main") } }),
    ).toBeNull()
    expect(messageBotOf({ kind: "user", source: null })).toBeNull()
  })

  it("names the bot from what the page knows, and is empty once the bot is gone", () => {
    const bots = value(ready({ a: "Aria" }))
    const render = (t = translateWith(en)) =>
      renderToStaticMarkup(createElement(MessageOrigin, { matched: "a", t, bots }))
    expect(render()).toBe('<span class="dshb-message-origin" title="From Aria">From Aria</span>')
    expect(render(translateWith(ja))).toContain("Aria から")
    bots.set(ready({ b: "Bee" }))
    expect(render()).toBe("")
    bots.set({ status: "loading" })
    expect(render()).toBe("")
  })
})

describe("the buttons of an approval card", () => {
  it("orders the offered actions and keeps one allowing button primary", () => {
    expect(approvalButtonsOf(["allow-once", "allow-turn", "reject"])).toEqual({
      actions: ["reject", "allow-once", "allow-turn"],
      primary: "allow-once",
    })
    expect(approvalButtonsOf(["allow-once", "reject", "always"])).toEqual({
      actions: ["reject", "allow-once", "always"],
      primary: "always",
    })
    expect(approvalButtonsOf(["allow-once", "reject"])).toEqual({
      actions: ["reject", "allow-once"],
      primary: "allow-once",
    })
  })
})
