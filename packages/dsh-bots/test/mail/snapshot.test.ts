import { describe, expect, it } from "vitest"
import { withNote } from "../../src/mail/kit/text"
import { sendersOf } from "../../src/mail/kit/tools"
import { messageFactFields, originalOf, snapshotOf } from "../../src/mail/model/snapshot"

describe("action snapshots", () => {
  it("read a message snapshot and refuse one without it", () => {
    const snapshot = { from: "a@example.com", own: ["a@example.com"], attachments: [] }
    expect(snapshotOf(snapshot)).toEqual(snapshot)
    expect(() => snapshotOf(undefined)).toThrow("the action has no snapshot of its message")
    expect(() => snapshotOf({ from: 1 })).toThrow("no snapshot")
    expect(() => snapshotOf({ from: "a@example.com", attachments: [] })).toThrow("no snapshot")
    expect(() => originalOf(snapshotOf(snapshot))).toThrow("the snapshot has no original message")
  })

  it("show the facts of the message an action acts on, on one line each", () => {
    expect(
      messageFactFields("INBOX:1:2", { from: "Ann\n<a@example.com>", subject: "Hi", date: "d" }),
    ).toEqual([
      { label: "Message", value: "INBOX:1:2" },
      { label: "From", value: "Ann <a@example.com>" },
      { label: "Subject", value: "Hi" },
      { label: "Date", value: "d" },
    ])
  })

  it("add a note and require the sender policy", () => {
    expect(withNote("a", undefined)).toBe("a")
    expect(withNote("a", "b")).toBe("a\nb")
    expect(() => sendersOf({} as never)).toThrow("the account's sender policy is not available")
  })
})
