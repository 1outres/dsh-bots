import { describe, expect, it } from "vitest"
import { attachmentIdOf } from "../../src/connector-outline/host/model/attachment-id"
import { editOf, editRequest } from "../../src/connector-outline/host/model/edits"
import { mentionedNames } from "../../src/connector-outline/host/model/mentions"
import { draftShape, sharingPrivacy } from "../../src/connector-outline/host/model/privacy"
import { proseMirrorText } from "../../src/connector-outline/host/model/prosemirror"
import { signedAddress } from "../../src/connector-outline/host/outline/address"
import type { OutlineDocument } from "../../src/connector-outline/host/outline/answers"
import { replyOf } from "../../src/connector-outline/host/outline/api"
import { describeFailure, OutlineError } from "../../src/connector-outline/host/outline/failure"
import { attachmentMarkdown } from "../../src/connector-outline/host/tools/attachments"

const me = { teamId: "t", userId: "ann" }

const draft = (change: Partial<OutlineDocument> = {}): OutlineDocument => ({
  id: "d1",
  url: "/doc/x-1",
  title: "X",
  text: "",
  revision: 1,
  createdAt: "",
  updatedAt: "",
  publishedAt: null,
  archivedAt: null,
  deletedAt: null,
  collectionId: null,
  parentDocumentId: null,
  ownerId: null,
  createdBy: { id: "ann", name: "Ann" },
  updatedBy: null,
  ...change,
})

describe("the shape of a private draft", () => {
  it("needs a draft of this user with no collection and no parent, or in the personal collection", () => {
    expect(draftShape(draft(), me)).toEqual({ kind: "private" })
    expect(draftShape(draft({ collectionId: "c", ownerId: "ann" }), me)).toEqual({
      kind: "private",
    })
    expect(draftShape(draft({ collectionId: "c" }), me)).toEqual({
      kind: "needs-collection",
      collectionId: "c",
    })
    expect(draftShape(draft({ collectionId: "c", ownerId: undefined }), me)).toEqual({
      kind: "needs-collection",
      collectionId: "c",
    })
    expect(draftShape(draft({ parentDocumentId: "p" }), me)).toEqual({
      kind: "not-private",
      reason: "it has a parent document",
    })
    expect(draftShape(draft({ createdBy: null }), me)).toEqual({
      kind: "not-private",
      reason: "another user created it",
    })
    expect(draftShape(draft({ publishedAt: "now" }), me)).toMatchObject({ kind: "not-private" })
    expect(draftShape(draft({ deletedAt: "now" }), me)).toEqual({
      kind: "not-private",
      reason: "it is in the trash",
    })
  })

  it("counts other people and groups but not the user itself", () => {
    const none = { users: [], groups: [], publicLinks: [] }
    expect(sharingPrivacy({ ...none, users: ["ann"] }, me)).toEqual({ private: true })
    expect(sharingPrivacy({ ...none, users: ["ann", "bob", "eve"] }, me)).toEqual({
      private: false,
      reason: "it is shared with 2 people",
    })
    expect(sharingPrivacy({ ...none, groups: ["g1", "g2"] }, me)).toEqual({
      private: false,
      reason: "it is shared with 2 groups",
    })
    expect(sharingPrivacy({ ...none, publicLinks: ["s1", "s2"] }, me)).toEqual({
      private: false,
      reason: "it has 2 public share links",
    })
  })
})

describe("comment text", () => {
  it("turns ProseMirror into lines, with mentions, emoji and unknown nodes shown", () => {
    expect(
      proseMirrorText({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Hi " },
              { type: "mention", attrs: { label: "Bob" } },
              { type: "text", text: " " },
              { type: "emoji", attrs: { "data-name": "smile" } },
              { type: "hard_break" },
              { type: "text", text: "next" },
            ],
          },
          {
            type: "bullet_list",
            content: [
              {
                type: "list_item",
                content: [{ type: "paragraph", content: [{ type: "text", text: "item" }] }],
              },
            ],
          },
          { type: "horizontal_rule" },
        ],
      }),
    ).toBe("Hi @Bob :smile:\nnext\nitem\n[horizontal_rule]")
    expect(proseMirrorText(null)).toBe("")
  })
})

describe("mentions", () => {
  it("finds the users and groups a markdown text mentions, once each", () => {
    expect(
      mentionedNames(
        "@[Bob](mention://m1/user/b) and @[Eve](mention://user/e), @[Bob](mention://m2/user/b), @[Doc](mention://m3/document/d)",
      ),
    ).toEqual(["Bob", "Eve"])
    expect(
      mentionedNames(
        '@[Ops \\[on call\\]](mention://m1/group/g1) @[Ann](mention://m2/user/a "card") @[Ops \\[on call\\]](mention://group/g1)',
      ),
    ).toEqual(["Ops [on call] (group)", "Ann"])
  })
})

describe("edits", () => {
  it("turn the edit arguments into Outline's update fields", () => {
    expect(editRequest(editOf({ text: "x" }))).toEqual({
      title: undefined,
      text: "x",
      editMode: "replace",
    })
    expect(editRequest(editOf({ title: "T" }))).toEqual({ title: "T" })
    expect(editRequest(editOf({ text: "b", edit_mode: "patch", find_text: "a" }))).toEqual({
      title: undefined,
      text: "b",
      editMode: "patch",
      findText: "a",
    })
    expect(() => editOf({ edit_mode: "append" })).toThrow("edit_mode append needs text")
  })
})

describe("Outline's answers", () => {
  const response = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
    status,
    headers,
    body: new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)),
    truncated: false,
  })
  const failureOf = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    try {
      replyOf("documents.info", response(status, body, headers))
    } catch (error) {
      if (error instanceof OutlineError) return error.failure
      throw error
    }
    throw new Error("no failure")
  }

  it("read an answer with no content as no content", () => {
    expect(replyOf("shares.info", { ...response(204, ""), body: new Uint8Array() })).toEqual({
      kind: "no-content",
    })
    expect(replyOf("documents.info", response(200, { ok: true, data: {} }))).toEqual({
      kind: "answer",
      answer: { ok: true, data: {} },
    })
  })

  it("read every kind of failure", () => {
    expect(failureOf(302, "", { location: "https://x" })).toEqual({
      kind: "redirected",
      status: 302,
      location: "https://x",
    })
    expect(failureOf(502, "<html>")).toEqual({ kind: "unreadable", status: 502 })
    expect(failureOf(200, { ok: false })).toMatchObject({ kind: "unexpected" })
    expect(failureOf(409, { ok: false, error: "document_conflict", message: "m" })).toEqual({
      kind: "conflict",
    })
    expect(
      failureOf(
        503,
        { ok: false, error: "service_unavailable", message: "Down" },
        { "retry-after": "30" },
      ),
    ).toEqual({
      kind: "failed",
      status: 503,
      error: "service_unavailable",
      message: "Down",
      retryAfterSeconds: 30,
    })
    expect(() => replyOf("documents.info", { ...response(200, "x"), truncated: true })).toThrow(
      "Outline's answer was larger than 32 MiB; ask for less (a smaller limit).",
    )
  })

  it("say what went wrong in one sentence", () => {
    expect(
      describeFailure({
        kind: "limited",
        error: "rate_limit_exceeded",
        message: "Slow",
        retryAfterSeconds: undefined,
      }),
    ).toBe("Outline: Slow (rate_limit_exceeded). Try again later.")
    expect(describeFailure({ kind: "unreadable", status: 502 })).toBe(
      "Outline answered HTTP 502 without an error it could read.",
    )
  })
})

describe("attachments", () => {
  const id = "1b9f6d0e-8c7a-4b5e-9f00-0000000000a1"

  it("take the attachment id from an id or from the link in a document", () => {
    expect(attachmentIdOf(id)).toBe(id)
    expect(attachmentIdOf(`/api/attachments.redirect?id=${id}`)).toBe(id)
    expect(attachmentIdOf(`https://wiki.example.com/api/attachments.redirect?id=${id}`)).toBe(id)
    expect(attachmentIdOf(`/api/attachments.redirect?download=1&id=${id}`)).toBe(id)
  })

  it("refuse an argument that holds no attachment id", () => {
    expect(() => attachmentIdOf("https://wiki.example.com/api/attachments.redirect")).toThrow(
      "is not an attachment id",
    )
    expect(() => attachmentIdOf("/api/attachments.redirect?id=not-an-id")).toThrow(
      "is not an attachment id",
    )
    expect(() => attachmentIdOf("1234")).toThrow("is not an attachment id")
  })

  it("join a relative signed address to the server and keep an absolute one", () => {
    expect(signedAddress("https://wiki.example.com/base", "/api/files.create").href).toBe(
      "https://wiki.example.com/base/api/files.create",
    )
    expect(signedAddress("https://wiki.example.com", "https://bucket.s3.example/").href).toBe(
      "https://bucket.s3.example/",
    )
    expect(() => signedAddress("https://wiki.example.com", "//evil.example/x")).toThrow("not a URL")
    expect(() => signedAddress("https://wiki.example.com", "file:///etc/passwd")).toThrow(
      "not http or https",
    )
  })

  it("write an image as an image and other files as a link with their size", () => {
    expect(attachmentMarkdown("a [b].png", "image/png", 3, "/u")).toBe("![a \\[b\\].png](/u)")
    expect(attachmentMarkdown("r.pdf", "application/pdf", 1234, "/u")).toBe("[r.pdf 1234](/u)")
  })
})
