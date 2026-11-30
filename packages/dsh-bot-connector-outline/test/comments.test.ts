import { describe, expect, it } from "vitest"
import { ANN, BOB } from "./support/fake-outline"
import { approve, ask, failureOf, fieldsOf, outlineSetup } from "./support/setup"

async function world() {
  const setup = await outlineSetup()
  await setup.ready()
  const team = setup.fake.addCollection({ name: "Team" })
  const guide = setup.fake.addDocument({
    title: "Guide",
    createdById: BOB.id,
    collectionId: team.id,
    publishedAt: "2026-11-02T00:00:00.000Z",
  })
  return { setup, guide }
}

describe("comments", () => {
  it("asks before commenting and names who a mention notifies", async () => {
    const { setup, guide } = await world()
    const text = `Please check @[Bob](mention://m1/user/${BOB.id})`
    const action = await ask(setup, "create_comment", { document_id: guide.id, text })
    expect(action.preview.title).toBe("Comment on this Outline document?")
    expect(action.preview.body).toBe(text)
    expect(fieldsOf(action)).toMatchObject({
      Document: "Guide",
      "Visible to": "everyone who can read the document",
      "Mentions (notified)": "Bob",
    })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("comments.create")).toEqual({ documentId: guide.id, text })
    const status = setup.ledger.get(action.id)?.status
    expect(status?.state === "succeeded" ? status.result : undefined).toMatchObject({
      document: { id: guide.id, title: "Guide", url: `${setup.fake.url}/doc/guide-${guide.urlId}` },
    })
  })

  it("replies to a comment", async () => {
    const { setup, guide } = await world()
    const first = setup.fake.addComment({ documentId: guide.id, text: "hi", createdById: BOB.id })
    const action = await ask(setup, "create_comment", {
      document_id: guide.id,
      text: "hello",
      parent_comment_id: first.id,
    })
    expect(fieldsOf(action)).toMatchObject({ "Reply to": first.id })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("comments.create")).toEqual({
      documentId: guide.id,
      text: "hello",
      parentCommentId: first.id,
    })
  })

  it("shows the old text when it changes or deletes a comment, and stops if the comment changed", async () => {
    const { setup, guide } = await world()
    const mine = setup.fake.addComment({ documentId: guide.id, text: "typo", createdById: ANN.id })
    const update = await ask(setup, "update_comment", { comment_id: mine.id, text: "fixed" })
    expect(update.preview.title).toBe("Change this Outline comment?")
    expect(update.preview.body).toBe("fixed")
    expect(fieldsOf(update)).toMatchObject({ Document: "Guide", "Current text": "typo" })
    expect((await approve(setup, update.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("comments.update")).toEqual({ id: mine.id, text: "fixed" })
    const remove = await ask(setup, "delete_comment", { comment_id: mine.id })
    expect(remove.preview.title).toBe("Delete this Outline comment?")
    expect(remove.preview.body).toBe("fixed")
    mine.updatedAt = "2026-12-01T00:00:00.000Z"
    const done = await approve(setup, remove.id)
    expect(failureOf(done)).toBe(
      "the comment changed since it was shown for approval; read it again",
    )
    expect(setup.fake.comments.has(mine.id)).toBe(true)
  })
})
