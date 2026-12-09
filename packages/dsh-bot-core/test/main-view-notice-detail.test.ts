import { describe, expect, it } from "vitest"
import { en, ja, type MessageKey } from "../src/client/i18n"
import { localeFormat } from "../src/client/locale-format"
import { noticeText } from "../src/client/main-view/notice-text"
import type { Translate } from "../src/client/types"
import { presentedNoticeOf } from "../src/host/channels/presented-notice"
import { heartbeatNotice } from "../src/host/heartbeat/texts"
import { sessionNotice } from "../src/host/managed/notice"
import { parseNoticeDetail } from "../src/host/notices/detail"
import {
  groupPausedNotice,
  pairPausedNotice,
  peerMessageNotice,
  undeliveredNotice,
} from "../src/host/peers/notice"
import { emptyNotice, type NoticeRun, runNotice } from "../src/host/schedule/notice"
import { spaceEventNotice } from "../src/host/spaces/texts"
import type { MainNoticeDetail } from "../src/shared/main-view"
import type { BotManagedSession } from "../src/shared/managed-sessions"

const run: NoticeRun = {
  jobId: "j1",
  name: "確認用通知",
  mode: "main",
  timezone: "Asia/Tokyo",
  trigger: "schedule",
  scheduledAt: 0,
  ranAt: 0,
}

const session: BotManagedSession = {
  botId: "a",
  sessionId: "s1",
  target: { kind: "bot" },
  answerer: "main",
  origin: "main",
  label: "Work",
  since: 1,
}

function translator(messages: Readonly<Record<string, string>>): Translate {
  return ((key: MessageKey, params?: Record<string, unknown>) =>
    (messages[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) =>
      String(params?.[name] ?? ""),
    )) as Translate
}

describe("the structured detail of a notice", () => {
  it("names the schedule and the stage of its run", () => {
    expect(runNotice(run, "do it", undefined, 0).detail).toEqual({
      kind: "schedule",
      name: "確認用通知",
      stage: "run",
    })
    expect(emptyNotice(run, "quiet").detail).toEqual({
      kind: "schedule",
      name: "確認用通知",
      stage: "quiet",
    })
  })

  it("counts the events a heartbeat waits for and tells whether its file has tasks", () => {
    const notice = heartbeatNotice({
      at: 0,
      timezone: "UTC",
      waiting: [],
      tasks: { kind: "text", text: "- a" },
    })
    expect(notice.detail).toEqual({ kind: "heartbeat", events: 0, file: true })
  })

  it("names the session and what happened to it", () => {
    expect(sessionNotice(session, { kind: "turn", turn: { phase: "completed" } }).detail).toEqual({
      kind: "session",
      label: "Work",
      stage: "completed",
    })
    expect(
      sessionNotice(session, {
        kind: "turn",
        turn: { phase: "completed" },
        goal: { phase: "complete" },
      }).detail,
    ).toEqual({ kind: "session", label: "Work", stage: "goal-complete" })
    expect(
      sessionNotice(session, { kind: "turn", turn: { phase: "failed", message: "x" } }).detail,
    ).toMatchObject({ stage: "failed" })
    expect(sessionNotice(session, { kind: "released", by: "owner" }).detail).toMatchObject({
      stage: "released",
    })
  })

  it("names the peer, or counts the messages that did not arrive", () => {
    const item = {
      messageId: "p1",
      toName: "Pico",
      groupName: "Research",
      withdrawal: "left-group",
      stopped: false,
    } as const
    expect(undeliveredNotice([item]).detail).toEqual({
      kind: "peer",
      stage: "undelivered",
      name: "Pico",
    })
    expect(undeliveredNotice([item, item]).detail).toEqual({ kind: "peer-undelivered", count: 2 })
    expect(pairPausedNotice("Pico", 0, 5, "UTC").detail).toEqual({
      kind: "peer",
      stage: "pair-paused",
      name: "Pico",
    })
    expect(groupPausedNotice("Research", 5).detail).toEqual({
      kind: "peer",
      stage: "group-paused",
      name: "Research",
    })
    expect(
      peerMessageNotice({
        messageId: "p2",
        message: {
          groupId: "g",
          from: "pico",
          to: "nova",
          threadId: "t",
          expectsReply: false,
          depth: 0,
          text: "hi",
          sentAt: 0,
          state: "delivered",
        },
        fromName: "Pico",
        groupName: "Research",
        replied: undefined,
      }).detail,
    ).toEqual({ kind: "peer", stage: "message", name: "Pico" })
  })

  it("counts the presented files that did not reach a chat", () => {
    const notice = presentedNoticeOf({
      kind: "environment-unavailable",
      files: [{ path: "/w/a" }, { path: "/w/b" }],
    })
    expect(notice?.detail).toEqual({ kind: "file", count: 2 })
  })

  it("names the Space and counts its operations", () => {
    const notice = spaceEventNotice(
      {
        botId: "b1",
        slug: "demo",
        title: "Demo",
        description: "",
        pinned: false,
        visibility: "public",
        visitorWrites: false,
        source: { kind: "snapshot", revision: 1 },
        createdAt: 1,
        updatedAt: 1,
      },
      true,
      [{ viewer: "public", name: "tap", data: null, at: 0 }],
      "n",
    )
    expect(notice.detail).toEqual({ kind: "space", title: "Demo", count: 1 })
  })
})

describe("parseNoticeDetail", () => {
  it("accepts a detail of the contract and refuses anything else", () => {
    expect(parseNoticeDetail({ kind: "file", count: 1 })).toEqual({ kind: "file", count: 1 })
    expect(parseNoticeDetail({ kind: "file", count: -1 })).toBeUndefined()
    expect(parseNoticeDetail({ kind: "other" })).toBeUndefined()
    expect(parseNoticeDetail("Schedule: run")).toBeUndefined()
    expect(parseNoticeDetail(undefined)).toBeUndefined()
  })
})

describe("noticeText", () => {
  const sentence = (messages: Record<string, string>, detail: MainNoticeDetail) => {
    const t = translator(messages)
    return noticeText(t, localeFormat(t), detail)
  }
  const messages = { en: en as Record<string, string>, ja: ja as Record<string, string> }

  it("builds a Japanese sentence out of the schedule name, not the English summary", () => {
    const text = sentence(messages.ja, { kind: "schedule", name: "確認用通知", stage: "run" })
    expect(text).toBe("「確認用通知」を実行")
  })

  it("builds an English sentence of the same detail", () => {
    expect(sentence(messages.en, { kind: "schedule", name: "Report", stage: "failed" })).toBe(
      '"Report" failed',
    )
  })

  it("puts the session label before its stage when there is one", () => {
    expect(sentence(messages.ja, { kind: "session", label: "作業", stage: "waiting" })).toBe(
      "作業：返事を待っています",
    )
    expect(sentence(messages.ja, { kind: "session", stage: "waiting" })).toBe("返事を待っています")
  })

  it("agrees with the number of events", () => {
    expect(
      sentence(messages.en, { kind: "connector-event", connectors: ["Gmail", "Proton"], count: 1 }),
    ).toBe("1 new event: Gmail, Proton")
    expect(sentence(messages.en, { kind: "peer-undelivered", count: 3 })).toBe(
      "3 messages not delivered",
    )
  })

  it("says nothing for a heartbeat that waits for nothing", () => {
    expect(sentence(messages.en, { kind: "heartbeat", events: 0, file: false })).toBeUndefined()
  })

  it("has a sentence in every language for every stage the contract names", () => {
    for (const language of [messages.en, messages.ja]) {
      for (const key of Object.keys(en).filter((name) => name.startsWith("mainView.noticeText."))) {
        expect(language[key]).toBeDefined()
      }
    }
  })
})
