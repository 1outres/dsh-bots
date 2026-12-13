import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { json } from "../../src/mail/kit/text"
import {
  approvedDraft,
  type DraftContent,
  type DraftRules,
  type DraftSnapshot,
  draftChanges,
  draftOutgoing,
  draftRecheck,
  draftSnapshotOf,
} from "../../src/mail/model/draft"
import type { HeaderField } from "../../src/mail/model/message"

const RULES: DraftRules = {
  own: ["bot@proton.me", "bot.alias@pm.me"],
  decodeWords: (text) => text.replace("=?UTF-8?B?5bGx55Sw?=", "山田"),
  selfReference: { kind: "none" },
}

const field = (name: string, value: string): HeaderField => ({ name, value })

const FIELDS: readonly HeaderField[] = [
  field("x-mailer", "Something"),
  field("from", "Bot <bot@proton.me>"),
  field("to", "=?UTF-8?B?5bGx55Sw?= <yamada@example.jp>, bob@example.com"),
  field("cc", ""),
  field("bcc", "audit@example.com"),
  field("subject", "=?UTF-8?B?5bGx55Sw?= plan"),
  field("in-reply-to", "<q1@example.com>"),
  field("references", "<q0@example.com>\r\n <q1@example.com>"),
  field("message-id", "<old@proton.me>"),
]

const REPORT = new TextEncoder().encode("numbers\n")

function content(changes: Partial<DraftContent> = {}): DraftContent {
  return {
    fields: FIELDS,
    body: { kind: "plain", text: "Hello\r\nthere" },
    attachments: [
      { filename: "report.txt", mimeType: "text/plain", disposition: "attachment", data: REPORT },
    ],
    ...changes,
  }
}

const replaced = (name: string, value: string | undefined) =>
  content({
    fields: [
      ...FIELDS.filter((item) => item.name !== name),
      ...(value === undefined ? [] : [field(name, value)]),
    ],
  })

describe("a saved draft as the message to send", () => {
  it("keeps the recipients with Bcc, the subject, the text, the reply headers and the attachments", () => {
    expect(draftOutgoing(content({ threadId: "t1" }), RULES)).toEqual({
      from: { name: "Bot", address: "bot@proton.me" },
      to: [{ name: "山田", address: "yamada@example.jp" }, { address: "bob@example.com" }],
      cc: [],
      bcc: [{ address: "audit@example.com" }],
      subject: "山田 plan",
      body: "Hello\nthere",
      inReplyTo: "<q1@example.com>",
      references: ["<q0@example.com>", "<q1@example.com>"],
      threadId: "t1",
      attachments: [
        {
          source: { kind: "draft", index: 0 },
          filename: "report.txt",
          mimeType: "text/plain",
          size: REPORT.byteLength,
          sha256: createHash("sha256").update(REPORT).digest("hex"),
        },
      ],
    })
  })

  it.each([
    ["an HTML body", content({ body: { kind: "html" } }), "is written in HTML"],
    ["an HTML version", content({ body: { kind: "alternative" } }), "has an HTML version"],
    ["no text", content({ body: { kind: "empty" } }), "has no plain-text body"],
    [
      "an inline part",
      content({
        attachments: [
          { filename: "a.png", mimeType: "image/png", disposition: "inline", data: REPORT },
        ],
      }),
      "attachment 1 of the draft is an inline part",
    ],
    [
      "a cid part",
      content({
        attachments: [
          { filename: "a.png", mimeType: "image/png", contentId: "<i1>", data: REPORT },
        ],
      }),
      "attachment 1 of the draft is an inline part",
    ],
    [
      "a part with no name",
      content({
        attachments: [{ mimeType: "image/png", disposition: "attachment", data: REPORT }],
      }),
      "attachment 1 of the draft has no file name",
    ],
    [
      "a part with a bad type",
      content({ attachments: [{ filename: "a", mimeType: "nonsense", data: REPORT }] }),
      '"nonsense" is not a media type',
    ],
    ["a Reply-To", replaced("reply-to", "other@example.com"), "has a Reply-To header"],
    ["no From", replaced("from", undefined), "must have exactly one From mailbox"],
    [
      "two From mailboxes",
      replaced("from", "bot@proton.me, ceo@example.com"),
      "must have exactly one From mailbox",
    ],
    [
      "a From of someone else",
      replaced("from", "ceo@example.com"),
      "ceo@example.com is not an address of this account",
    ],
    [
      "an unreadable recipient",
      replaced("to", "ann@example.com, Bob <bob@>"),
      "the To header of the draft has an address that cannot be read",
    ],
    [
      "an encoded address",
      replaced("cc", "=?UTF-8?B?YUBiLmM=?="),
      "the Cc header of the draft has an address that cannot be read",
    ],
    [
      "no recipient",
      content({ fields: FIELDS.filter((item) => !["to", "bcc"].includes(item.name)) }),
      "the message has no recipient",
    ],
    [
      "two subjects",
      content({ fields: [...FIELDS, field("subject", "again")] }),
      "the draft has 2 Subject headers",
    ],
    ["a subject with a tab", replaced("subject", "a\tb"), "line break or control character"],
    [
      "a bad In-Reply-To",
      replaced("in-reply-to", "q1@example.com"),
      "In-Reply-To is not one Message-ID",
    ],
    [
      "bad References",
      replaced("references", "<q0@example.com> (comment)"),
      "References has something that is not a Message-ID",
    ],
    [
      "a long text",
      content({ body: { kind: "plain", text: "x".repeat(100_001) } }),
      "longer than 100000 characters",
    ],
  ])("refuses a draft with %s", (_name, draft, reason) => {
    expect(() => draftOutgoing(draft, RULES)).toThrow(reason)
  })

  it("sends no References when there are none, and accepts the account's other address", () => {
    const message = draftOutgoing(
      content({
        fields: [field("from", "bot.alias@pm.me"), field("to", "ann@example.com")],
        attachments: [],
      }),
      RULES,
    )
    expect(message).toEqual({
      from: { address: "bot.alias@pm.me" },
      to: [{ address: "ann@example.com" }],
      cc: [],
      bcc: [],
      subject: "",
      body: "Hello\nthere",
      attachments: [],
    })
  })

  it("drops only the draft's own reference that the server added", () => {
    const rules: DraftRules = {
      ...RULES,
      selfReference: {
        kind: "stable-id",
        header: "X-Pm-Internal-Id",
        domain: "protonmail.internalid",
      },
    }
    const draft = (fields: readonly HeaderField[]) =>
      content({ fields: [...FIELDS.filter((item) => item.name !== "references"), ...fields] })
    expect(
      draftOutgoing(
        draft([
          field("x-pm-internal-id", "self=="),
          field(
            "references",
            "<q1@example.com> <parent==@protonmail.internalid> <self==@protonmail.internalid>",
          ),
        ]),
        rules,
      ).references,
    ).toEqual(["<q1@example.com>", "<parent==@protonmail.internalid>"])
    expect(
      draftOutgoing(
        draft([
          field("x-pm-internal-id", "self=="),
          field("references", "<self==@protonmail.internalid>"),
        ]),
        rules,
      ).references,
    ).toBeUndefined()
    expect(() => draftOutgoing(draft([]), rules)).toThrow(
      "the draft has no X-Pm-Internal-Id header, so its own reference cannot be found",
    )
  })
})

describe("a draft shown for approval", () => {
  const shown: DraftSnapshot = {
    draft: { id: "Drafts:7:1", revision: "7:1" },
    message: draftOutgoing(content(), RULES),
  }
  const changed = (
    changes: Partial<DraftSnapshot["message"]>,
    revision = "7:1",
  ): DraftSnapshot => ({
    draft: { id: "Drafts:7:1", revision },
    message: { ...shown.message, ...changes },
  })

  it("survives the snapshot's JSON", () => {
    expect(draftSnapshotOf(json(shown))).toEqual(shown)
    expect(() => draftSnapshotOf(undefined)).toThrow("the action has no snapshot of its draft")
    expect(() => draftSnapshotOf(json({ from: "x", attachments: [] }))).toThrow(
      "the action has no snapshot of its draft",
    )
  })

  it("names every field that changed", () => {
    expect(draftChanges(shown, shown)).toEqual([])
    expect(
      draftChanges(
        shown,
        changed(
          {
            from: { address: "bot.alias@pm.me" },
            to: [],
            cc: [{ address: "c@example.com" }],
            bcc: [],
            subject: "new",
            body: "new",
            inReplyTo: "<x@example.com>",
            references: [],
            threadId: "t2",
          },
          "7:2",
        ),
      ),
    ).toEqual([
      "revision",
      "from",
      "to",
      "cc",
      "bcc",
      "subject",
      "body",
      "in-reply-to",
      "references",
      "thread",
    ])
    const [attachment] = shown.message.attachments
    if (attachment === undefined) throw new Error("no attachment")
    expect(draftChanges(shown, changed({ attachments: [{ ...attachment, sha256: "0" }] }))).toEqual(
      ["attachment 1"],
    )
    expect(draftChanges(shown, changed({ attachments: [] }))).toEqual(["attachments"])
  })

  it("refuses a draft that is gone or changed, and sends the shown one otherwise", () => {
    expect(draftRecheck("Drafts:7:1", shown, shown)).toEqual({ proceed: true })
    expect(draftRecheck("Drafts:7:1", shown, undefined)).toEqual({
      proceed: false,
      reason: "draft Drafts:7:1 is not in the drafts any more: it was sent, deleted or replaced",
    })
    expect(draftRecheck("Drafts:7:1", shown, changed({ subject: "new", body: "new" }))).toEqual({
      proceed: false,
      reason: "draft Drafts:7:1 is not the one shown for approval any more (subject, body differ)",
    })
    expect(approvedDraft("Drafts:7:1", shown, shown)).toBe(shown)
    expect(() => approvedDraft("Drafts:7:1", shown, changed({ body: "new" }))).toThrow(
      "draft Drafts:7:1 is not the one shown for approval any more (body differ), so nothing was sent",
    )
    expect(() => approvedDraft("Drafts:7:1", undefined, undefined)).toThrow(
      "draft Drafts:7:1 is not in the drafts any more: it was sent, deleted or replaced, so nothing was sent",
    )
    const now = changed({ body: "new" })
    expect(approvedDraft("Drafts:7:1", undefined, now)).toBe(now)
  })
})
