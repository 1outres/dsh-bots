import { describe, expect, it } from "vitest"
import { messageHeader } from "../src/host/channels/header"
import { countableOf } from "../src/host/reading/count"
import { appendEvent, emptyReadingLog, itemsOfLogs } from "../src/host/reading/log"
import type { TimedPosition } from "../src/host/reading/record"
import { ANSWER, logBuilder, message } from "./support/main-view"

const channelMessage = (id: string, text: string, owner: boolean) => {
  const header = messageHeader({
    channel: "Discord",
    place: { kind: "direct" },
    sender: { id: "1", displayName: "Alice", handle: "alice", bot: false },
    owner,
  })
  return { id, content: [{ type: "text", text: `${header}\n${text}` }] }
}

function fold(events: readonly Parameters<typeof appendEvent>[1][]) {
  let log = emptyReadingLog("s")
  const owners: TimedPosition[] = []
  const timeline: TimedPosition[] = []
  for (const event of events) {
    const step = appendEvent(log, event)
    log = step.log
    owners.push(...step.owners)
    timeline.push(...step.timeline)
  }
  return { log, owners, timeline }
}

describe("the reading log of a Main", () => {
  it("keeps the countable items and the answered questions", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.user("u", [{ type: "text", text: "go" }])
    log.assistant("r1", [{ type: "text", text: "done" }])
    log.present(1, [{ path: "/w/a.txt" }])
    log.call("q1", "ask_user_question", { questions: [{ id: "q", question: "When?" }] })
    log.result("q1", { content: ANSWER([{ id: "q", selected: ["now"] }]) })
    log.call("c1", "mail_send", {})
    log.result("c1", { meta: { actionId: "a1" } })
    log.turnEnd(1, { kind: "error", error: { message: "boom", code: "E" } })
    const { log: reading } = fold(log.events)
    expect(countableOf(reading.items, () => true).map((item) => item.kind.kind)).toEqual([
      "reply",
      "presented",
      "approval",
      "turn",
    ])
    expect(reading.items.items.map((item) => item.kind.kind)).toEqual([
      "reply",
      "presented",
      "question",
      "approval",
      "turn",
    ])
  })

  it("uses the first splice of the owner's message for every owner position", () => {
    const log = logBuilder()
    log.turnStart(1)
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.assistant("r1", [{ type: "text", text: "reply" }])
    log.splice("next-turn", 0, 1, [])
    log.splice("next-turn", 0, 0, [message("q1", "later")])
    log.user("q1", [{ type: "text", text: "later" }])
    const { log: reading, owners, timeline } = fold(log.events)
    expect(owners.map((owner) => owner.seq)).toEqual([2, 2, 2])
    expect(reading.splices.has("q1")).toBe(false)
    expect(timeline.map((item) => item.seq)).toContain(6)
  })

  it("reveals only the owner's messages as owner positions", () => {
    const ownerLog = logBuilder()
    ownerLog.assistant("r1", [{ type: "text", text: "hello" }])
    ownerLog.user("u1", channelMessage("u1", "hi", true).content)
    expect(fold(ownerLog.events).owners.map((owner) => owner.seq)).toEqual([2])

    const otherLog = logBuilder()
    otherLog.assistant("r1", [{ type: "text", text: "hello" }])
    otherLog.user("u1", channelMessage("u1", "hi", false).content)
    expect(fold(otherLog.events).owners).toEqual([])
  })

  it("ignores an event that is not newer than the cursor", () => {
    const log = logBuilder()
    log.assistant("r1", [{ type: "text", text: "one" }])
    const first = fold(log.events).log
    const step = appendEvent(first, log.events[0] as Parameters<typeof appendEvent>[1])
    expect(step.log).toBe(first)
    expect(step.owners).toEqual([])
    expect(step.timeline).toEqual([])
  })

  it("combines the items of the Mains in order", () => {
    const first = logBuilder()
    first.assistant("r1", [{ type: "text", text: "one" }])
    const second = logBuilder()
    second.assistant("r2", [{ type: "text", text: "two" }])
    const logs = new Map([
      ["m1", fold(first.events).log],
      ["m2", fold(second.events).log],
    ])
    expect(itemsOfLogs(logs, ["m1", "m2"]).items.map((item) => item.id)).toEqual(["r1", "r2"])
  })
})
