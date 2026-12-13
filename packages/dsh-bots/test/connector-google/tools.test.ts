import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { actionViews } from "../../../dsh-bot-core/test/connections-support"
import {
  approve,
  ask,
  call,
  googleSetup,
  ready,
  signal,
  signIn,
  startWorld,
  world,
} from "./support"

const fake = world.fake
beforeAll(startWorld)
afterAll(() => fake.close())

const ACCOUNT = { account: "alice@example.com" }

async function aliceSetup() {
  const setup = googleSetup()
  await signIn(setup, "alice@example.com")
  await ready(setup)
  const run = (connectorId: string, tool: string, args: Record<string, unknown> = {}) =>
    setup.broker.call(call(connectorId, tool, { ...ACCOUNT, ...args }), signal())
  const decide = async (connectorId: string, tool: string, args: Record<string, unknown>) => {
    await ask(setup, call(connectorId, tool, { ...ACCOUNT, ...args }))
    const action = setup.ledger.list("b1").at(-1)
    return { action, done: await approve(setup, action?.id ?? "") }
  }
  return { setup, run, decide }
}

describe("every Gmail tool against the fake Google", () => {
  it("reads threads and attachments, keeps drafts, labels and filters, and asks before deleting any of them", async () => {
    const { setup, run, decide } = await aliceSetup()
    setup.environment.files.set(
      "/home/bot/workspace/notes.txt",
      new TextEncoder().encode("attached notes"),
    )
    await decide("gmail", "send", {
      to: ["alice@example.com"],
      subject: "Notes",
      body: "here",
      attachments: ["notes.txt"],
    })
    const sent = fake.sent("alice@example.com").at(-1)
    const message = await run("gmail", "get_message", { message_id: sent?.id })
    expect(message.text).toContain("notes.txt (text/plain")
    const attachmentId = /notes\.txt \(text\/plain, [^,]+, id ([^)]+)\)/.exec(message.text)?.[1]
    await run("gmail", "get_attachment", {
      message_id: sent?.id,
      attachment_id: attachmentId,
      path: "saved/notes.txt",
    })
    expect(
      new TextDecoder().decode(setup.environment.files.get("/home/bot/workspace/saved/notes.txt")),
    ).toBe("attached notes")
    await run("gmail", "save_message", {
      message_id: sent?.id,
      path: "saved/notes.eml",
      format: "eml",
    })
    expect(
      new TextDecoder().decode(setup.environment.files.get("/home/bot/workspace/saved/notes.eml")),
    ).toBe(sent?.raw)
    const thread = await run("gmail", "get_thread", { thread_id: sent?.threadId })
    expect(thread.text).toContain("Subject: Notes")

    const draft = await run("gmail", "create_draft", {
      to: ["bob@example.com"],
      subject: "Draft one",
      body: "first",
    })
    const draftId = (draft.data as { result: { id: string } }).result.id
    await run("gmail", "update_draft", {
      draft_id: draftId,
      to: ["bob@example.com"],
      subject: "Draft two",
      body: "second",
    })
    expect((await run("gmail", "get_draft", { draft_id: draftId })).text).toContain(
      "Subject: Draft two",
    )
    expect((await run("gmail", "list_drafts")).text).toContain("Draft two")
    const deleted = await decide("gmail", "delete_draft", { draft_id: draftId })
    expect(deleted.action?.preview.fields).toContainEqual({ label: "Subject", value: "Draft two" })
    expect(deleted.done?.status.state).toBe("succeeded")

    const label = await run("gmail", "create_label", { name: "Receipts" })
    const labelId = (label.data as { result: { id: string } }).result.id
    await run("gmail", "update_label", { label_id: labelId, name: "Receipts 2026" })
    expect((await run("gmail", "list_labels")).text).toContain("Receipts 2026")
    const removed = await decide("gmail", "delete_label", { label_id: labelId })
    expect(removed.action?.preview.fields[1]).toEqual({
      label: "Label",
      value: `Receipts 2026 (${labelId})`,
    })
    expect(removed.done?.status.state).toBe("succeeded")

    const filter = await decide("gmail", "create_filter", {
      from: "news@example.com",
      remove_label_ids: ["INBOX"],
      forward: "archive@example.com",
    })
    expect(filter.action?.preview.fields).toContainEqual({
      label: "Forward every match to",
      value: "archive@example.com",
    })
    const status = filter.done?.status
    if (status?.state !== "succeeded") throw new Error("the filter was not created")
    const filterId = (status.result as { readonly id: string }).id
    expect((await run("gmail", "list_filters")).text).toContain("news@example.com")
    expect(
      (await decide("gmail", "delete_filter", { filter_id: filterId })).done?.status.state,
    ).toBe("succeeded")

    const trashed = await decide("gmail", "trash", { message_id: sent?.id })
    expect(trashed.done?.status.state).toBe("succeeded")
    expect(
      fake.accounts.get("alice@example.com")?.messages.get(sent?.id ?? "")?.labelIds,
    ).toContain("TRASH")
    expect((await decide("gmail", "untrash", { message_id: sent?.id })).done?.status.state).toBe(
      "succeeded",
    )
    expect(
      fake.accounts.get("alice@example.com")?.messages.get(sent?.id ?? "")?.labelIds,
    ).not.toContain("TRASH")
  })
})

describe("saving a message", () => {
  it("saves its HTML body in UTF-8 and refuses a message without one, without marking it read", async () => {
    const { setup, run } = await aliceSetup()
    const body = '<p>café</p><label style="background:#000">Yes</label>'
    const incoming = fake.deliver("alice@example.com", {
      from: "Form <form@example.com>",
      subject: "Answers",
      text: "Choose one.",
      html: body,
      verified: true,
    })
    const labels = [
      ...(fake.accounts.get("alice@example.com")?.messages.get(incoming.id)?.labelIds ?? []),
    ]
    const saved = await run("gmail", "save_message", {
      message_id: incoming.id,
      path: "mail/answers.html",
      format: "html",
    })
    expect(
      new TextDecoder().decode(
        setup.environment.files.get("/home/bot/workspace/mail/answers.html"),
      ),
    ).toBe(body)
    expect(saved.data).toMatchObject({
      result: {
        path: "/home/bot/workspace/mail/answers.html",
        bytes: Buffer.byteLength(body),
        format: "html",
      },
    })
    expect(fake.accounts.get("alice@example.com")?.messages.get(incoming.id)?.labelIds).toEqual(
      labels,
    )
    expect(labels).toContain("UNREAD")
    const plain = fake.deliver("alice@example.com", {
      from: "Plain <plain@example.com>",
      subject: "Plain",
      text: "only text",
      verified: true,
    })
    await expect(
      run("gmail", "save_message", { message_id: plain.id, path: "plain.html", format: "html" }),
    ).rejects.toThrow(`message ${plain.id} has no HTML body`)
  })
})

describe("sending a saved Gmail draft", () => {
  const idOf = (reply: { readonly data?: unknown }) =>
    (reply.data as { result: { id: string } }).result.id

  it("asks first, then sends the approved draft with drafts.send in its thread", async () => {
    const { setup, run, decide } = await aliceSetup()
    const incoming = fake.deliver("alice@example.com", {
      from: "Dave <dave@example.net>",
      subject: "Lunch?",
      text: "Friday?",
    })
    const draftId = idOf(
      await run("gmail", "create_draft", {
        bcc: ["carol@example.org"],
        subject: "Re: Lunch?",
        body: "Yes, Friday.",
        reply_to_message_id: incoming.id,
      }),
    )
    const before = fake.sent("alice@example.com").length
    const { action, done } = await decide("gmail", "send_draft", { draft_id: draftId })
    const fields = Object.fromEntries(
      (action?.preview.fields ?? []).map((field) => [field.label, field.value]),
    )
    expect(fields).toMatchObject({
      From: "alice@example.com",
      To: "Dave <dave@example.net>",
      Bcc: "carol@example.org",
      Subject: "Re: Lunch?",
      Draft: draftId,
      "After sending": "Gmail removes the draft when it sends it.",
    })
    expect(fields["In reply to"]).toMatch(/^<in.+@sender\.example>$/)
    expect(action?.preview.body).toBe("Yes, Friday.")
    expect(done?.status.state).toBe("succeeded")
    const sent = fake.sent("alice@example.com")
    expect(sent).toHaveLength(before + 1)
    expect(sent.at(-1)?.threadId).toBe(incoming.threadId)
    expect(sent.at(-1)?.raw).toContain("Bcc: carol@example.org")
    expect(sent.at(-1)?.raw).toContain(`In-Reply-To: ${fields["In reply to"]}`)
    expect(fake.accounts.get("alice@example.com")?.drafts.has(draftId)).toBe(false)
    expect(fake.requests).toContainEqual({
      method: "POST",
      path: "/upload/gmail/v1/users/me/drafts/send",
      query: expect.any(String),
    })
    expect(setup.ledger.get(action?.id ?? "")?.status).toMatchObject({
      result: { draftId, threadId: incoming.threadId },
    })
  })

  it("sends the draft's attachments, read from Gmail and checked by sha256", async () => {
    const { decide } = await aliceSetup()
    const draft = fake.createDraft(
      "alice@example.com",
      [
        "From: alice@example.com",
        "To: bob@example.com",
        "Subject: Numbers",
        'Content-Type: multipart/mixed; boundary="b1"',
        "",
        "--b1",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "See the file.",
        "--b1",
        'Content-Type: text/csv; name="numbers.csv"',
        'Content-Disposition: attachment; filename="numbers.csv"',
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from("a,b\n1,2\n").toString("base64"),
        "--b1--",
        "",
      ].join("\r\n"),
    )
    const { action, done } = await decide("gmail", "send_draft", { draft_id: draft.id })
    expect(action?.preview.fields).toContainEqual({
      label: "Attachment 1",
      value: expect.stringMatching(/^numbers\.csv \(text\/csv, 8 B, sha256 [0-9a-f]{64}\)$/),
    })
    expect(done?.status.state).toBe("succeeded")
    const raw = fake.sent("alice@example.com").at(-1)?.raw ?? ""
    expect(raw).toContain('filename="numbers.csv"')
    expect(raw).toContain(Buffer.from("a,b\n1,2\n").toString("base64"))
  })

  it("refuses a draft that changed while it waited, and sends nothing", async () => {
    const { setup, run } = await aliceSetup()
    const draftId = idOf(
      await run("gmail", "create_draft", { to: ["bob@example.com"], subject: "Old", body: "old" }),
    )
    await ask(setup, call("gmail", "send_draft", { ...ACCOUNT, draft_id: draftId }))
    const action = setup.ledger.list("b1").at(-1)
    await run("gmail", "update_draft", {
      draft_id: draftId,
      to: ["bob@example.com"],
      subject: "New",
      body: "new",
    })
    const before = fake.sent("alice@example.com").length
    const done = await approve(setup, action?.id ?? "")
    expect(done?.status).toMatchObject({
      state: "failed",
      reason: `draft ${draftId} is not the one shown for approval any more (revision, subject, body, thread differ)`,
    })
    expect(fake.sent("alice@example.com")).toHaveLength(before)
    expect(fake.accounts.get("alice@example.com")?.drafts.has(draftId)).toBe(true)
  })

  it("refuses an HTML draft and a draft from another address when asked", async () => {
    const { run } = await aliceSetup()
    const alternative = fake.createDraft(
      "alice@example.com",
      [
        "From: alice@example.com",
        "To: bob@example.com",
        "Subject: Fancy",
        'Content-Type: multipart/alternative; boundary="a1"',
        "",
        "--a1",
        "Content-Type: text/plain",
        "",
        "plain",
        "--a1",
        "Content-Type: text/html",
        "",
        "<p>rich</p>",
        "--a1--",
        "",
      ].join("\r\n"),
    )
    await expect(run("gmail", "send_draft", { draft_id: alternative.id })).rejects.toThrow(
      "the draft has an HTML version",
    )
    const alias = fake.createDraft(
      "alice@example.com",
      ["From: alias@example.com", "To: bob@example.com", "Subject: s", "", "x", ""].join("\r\n"),
    )
    await expect(run("gmail", "send_draft", { draft_id: alias.id })).rejects.toThrow(
      "alias@example.com is not an address of this account",
    )
    await expect(run("gmail", "send_draft", { draft_id: "r-missing" })).rejects.toThrow(
      "there is no draft r-missing",
    )
  })
})

describe("every Calendar tool against the fake Google", () => {
  it("lists, searches and checks free time, and asks before changing or deleting an event with guests", async () => {
    const { run, decide } = await aliceSetup()
    expect((await run("gcal", "list_calendars")).text).toContain(
      "alice@example.com (owner, primary)",
    )
    const shared = fake.insertEvent(
      "alice@example.com",
      {
        summary: "Planning",
        start: { dateTime: "2026-12-10T10:00:00+09:00" },
        end: { dateTime: "2026-12-10T11:00:00+09:00" },
        attendees: [{ email: "alice@example.com" }, { email: "dan@example.org" }],
      },
      "alice@example.com",
    )
    const listed = await run("gcal", "list_events", {
      time_min: "2026-12-10T00:00:00+09:00",
      time_max: "2026-12-11T00:00:00+09:00",
    })
    expect(listed.text).toContain("Planning")
    expect((await run("gcal", "search_events", { query: "plan" })).text).toContain(shared.id)
    expect((await run("gcal", "get_event", { event_id: shared.id })).text).toContain(
      "dan@example.org",
    )
    const busy = await run("gcal", "freebusy", {
      time_min: "2026-12-10T00:00:00+09:00",
      time_max: "2026-12-11T00:00:00+09:00",
    })
    expect(busy.text).toContain("2026-12-10T10:00:00+09:00")
    const update = await decide("gcal", "update_event", {
      event_id: shared.id,
      summary: "Planning (moved)",
      start: "2026-12-10T13:00:00+09:00",
      end: "2026-12-10T14:00:00+09:00",
      send_updates: "all",
    })
    expect(update.action?.preview.fields).toContainEqual({ label: "Now: title", value: "Planning" })
    expect(update.action?.preview.fields).toContainEqual({
      label: "New: title",
      value: "Planning (moved)",
    })
    expect(update.done?.status.state).toBe("succeeded")
    const gone = await decide("gcal", "delete_event", { event_id: shared.id, send_updates: "all" })
    expect(gone.action?.preview.fields).toContainEqual({
      label: "title",
      value: "Planning (moved)",
    })
    expect(gone.done?.status.state).toBe("succeeded")
    expect((await run("gcal", "get_event", { event_id: shared.id })).data).toMatchObject({
      result: { status: "cancelled" },
    })
  })

  it("refuses an approved change when the event changed after the preview", async () => {
    const { setup, run } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "Solo",
      start: "2026-12-12",
      end: "2026-12-13",
    })
    const id = (created.data as { result: { id: string } }).result.id
    await ask(
      setup,
      call("gcal", "delete_event", { ...ACCOUNT, event_id: id, send_updates: "none" }),
    )
    const action = setup.ledger.list("b1").at(-1)
    await run("gcal", "update_personal_event", { event_id: id, summary: "Solo (edited)" })
    const done = await approve(setup, action?.id ?? "")
    expect(done?.status).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("changed since it was shown"),
    })
  })
})

describe("changing an event between all day and a time", () => {
  const idOf = (reply: { readonly data?: unknown }) =>
    (reply.data as { result: { id: string } }).result.id
  const resultOf = (reply: { readonly data?: unknown }) =>
    (reply.data as { result: { id: string; start: unknown; end: unknown } }).result
  const requests = (method: string) =>
    fake.requests.filter((request) => request.method === method && request.path.includes("/events"))

  it("changes an all day event to one with a time and keeps its id", async () => {
    const { run } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "All day",
      start: "2026-12-20",
      end: "2026-12-21",
    })
    const id = idOf(created)
    const changed = await run("gcal", "update_personal_event", {
      event_id: id,
      start: "2026-12-20T10:00:00+09:00",
      end: "2026-12-20T11:00:00+09:00",
    })
    expect(resultOf(changed).id).toBe(id)
    expect(resultOf(changed).start).toEqual({ dateTime: "2026-12-20T10:00:00+09:00" })
    expect(resultOf(changed).end).toEqual({ dateTime: "2026-12-20T11:00:00+09:00" })
    const read = (await run("gcal", "get_event", { event_id: id })).data as {
      result: { id: string; start: unknown; end: unknown }
    }
    expect(read.result.id).toBe(id)
    expect(read.result.start).toEqual({ dateTime: "2026-12-20T10:00:00+09:00" })
    expect(read.result.end).toEqual({ dateTime: "2026-12-20T11:00:00+09:00" })
  })

  it("changes an event with a time to an all day event and keeps its id", async () => {
    const { run } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "Timed",
      start: "2026-12-20T10:00:00+09:00",
      end: "2026-12-20T11:00:00+09:00",
    })
    const id = idOf(created)
    const changed = await run("gcal", "update_personal_event", {
      event_id: id,
      start: "2026-12-21",
      end: "2026-12-22",
    })
    expect(resultOf(changed).id).toBe(id)
    expect(resultOf(changed).start).toEqual({ date: "2026-12-21" })
    expect(resultOf(changed).end).toEqual({ date: "2026-12-22" })
  })

  it("refuses one side without the other when the kind of the event would change", async () => {
    const { run } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "All day",
      start: "2026-12-20",
      end: "2026-12-21",
    })
    const id = idOf(created)
    const before = requests("PATCH").length
    await expect(
      run("gcal", "update_personal_event", {
        event_id: id,
        start: "2026-12-20T10:00:00+09:00",
      }),
    ).rejects.toThrow("start is timed but the event's end is all day: give end too")
    await expect(
      run("gcal", "update_personal_event", {
        event_id: id,
        end: "2026-12-21T10:00:00+09:00",
      }),
    ).rejects.toThrow("end is timed but the event's start is all day: give start too")
    expect(requests("PATCH")).toHaveLength(before)
    const read = (await run("gcal", "get_event", { event_id: id })).data as {
      result: { start: unknown; end: unknown }
    }
    expect(read.result.start).toEqual({ date: "2026-12-20" })
    expect(read.result.end).toEqual({ date: "2026-12-21" })
  })

  it("refuses a new event whose start and end are of different kinds", async () => {
    const { run } = await aliceSetup()
    const before = requests("POST").length
    await expect(
      run("gcal", "create_personal_event", {
        summary: "Mixed",
        start: "2026-12-20",
        end: "2026-12-20T11:00:00+09:00",
      }),
    ).rejects.toThrow("start is all day but end is timed: give both all day or both timed")
    expect(requests("POST")).toHaveLength(before)
  })

  it("refuses one side through the approved tool when the kind of the event would change", async () => {
    const { run, decide } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "All day",
      start: "2026-12-20",
      end: "2026-12-21",
    })
    const id = idOf(created)
    const changed = await decide("gcal", "update_event", {
      event_id: id,
      start: "2026-12-20T10:00:00+09:00",
      send_updates: "none",
    })
    expect(changed.done?.status).toMatchObject({
      state: "failed",
      reason: "start is timed but the event's end is all day: give end too",
    })
    const read = (await run("gcal", "get_event", { event_id: id })).data as {
      result: { start: unknown; end: unknown }
    }
    expect(read.result.start).toEqual({ date: "2026-12-20" })
    expect(read.result.end).toEqual({ date: "2026-12-21" })
  })

  it("changes an all day event to one with a time through the approved tool too", async () => {
    const { run, decide } = await aliceSetup()
    const created = await run("gcal", "create_personal_event", {
      summary: "All day",
      start: "2026-12-20",
      end: "2026-12-21",
    })
    const id = idOf(created)
    const changed = await decide("gcal", "update_event", {
      event_id: id,
      start: "2026-12-20T10:00:00+09:00",
      end: "2026-12-20T11:00:00+09:00",
      send_updates: "none",
    })
    expect(changed.done?.status.state).toBe("succeeded")
    const read = (await run("gcal", "get_event", { event_id: id })).data as {
      result: { id: string; start: unknown }
    }
    expect(read.result.id).toBe(id)
    expect(read.result.start).toEqual({ dateTime: "2026-12-20T10:00:00+09:00" })
  })
})

describe("the action a channel's approvers see", () => {
  it("names the tool, starts its preview with the account and keeps every field short enough for a card", async () => {
    const { setup, decide } = await aliceSetup()
    const incoming = fake.deliver("alice@example.com", {
      from: "Dave <dave@example.net>",
      subject: "Lunch?",
      text: "Friday?",
    })
    await ask(
      setup,
      call("gmail", "reply", {
        ...ACCOUNT,
        message_id: incoming.id,
        body: "Yes.",
        reply_all: false,
        quote: true,
      }),
    )
    await decide("gcal", "create_event_with_attendees", {
      summary: "Kickoff",
      start: "2026-12-03T10:00:00+09:00",
      end: "2026-12-03T11:00:00+09:00",
      attendees: ["bob@example.com"],
      send_updates: "all",
    })
    const views = actionViews(setup, "b1")
    expect(
      views.map((view) => [view.toolName, view.connector.name, view.preview.fields[0]]),
    ).toEqual([
      ["gmail_reply", "Gmail", { label: "Account", value: "alice@example.com" }],
      [
        "gcal_create_event_with_attendees",
        "Google Calendar",
        { label: "Account", value: "alice@example.com" },
      ],
    ])
    for (const view of views) {
      for (const field of view.preview.fields)
        expect([...field.value].length).toBeLessThanOrEqual(300)
    }
  })
})
