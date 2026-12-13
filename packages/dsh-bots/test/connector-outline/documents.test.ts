import { describe, expect, it } from "vitest"
import { ANN, BOB } from "./support/fake-outline"
import { approve, ask, failureOf, fieldsOf, outlineSetup } from "./support/setup"

const PUBLISHED = "2026-11-02T00:00:00.000Z"

async function world() {
  const setup = await outlineSetup()
  await setup.ready()
  const team = setup.fake.addCollection({ name: "Team" })
  const secret = setup.fake.addCollection({ name: "Board", permission: null, members: [ANN.id] })
  const personal = setup.fake.addCollection({ name: "Ann", ownerId: ANN.id })
  const guide = setup.fake.addDocument({
    title: "Guide",
    text: "old",
    createdById: BOB.id,
    collectionId: team.id,
    publishedAt: PUBLISHED,
    revision: 7,
  })
  return { setup, team, secret, personal, guide }
}

describe("creating documents others can see", () => {
  it("asks before publishing a new document, showing who sees it and who is notified", async () => {
    const { setup, team } = await world()
    const text = `Hello @[Bob](mention://m1/user/${BOB.id})`
    const action = await ask(setup, "create_document", {
      title: "News",
      text,
      collection_id: team.id,
      publish: true,
    })
    expect(setup.fake.calls("documents.create")).toEqual([])
    expect(action.preview.title).toBe("Publish a new Outline document?")
    expect(action.preview.body).toBe(text)
    expect(fieldsOf(action)).toMatchObject({
      Account: expect.stringContaining("<ann@example.com>"),
      Title: "News",
      Collection: "Team",
      "Visible to": "every member of the workspace (not guests)",
      "Mentions (notified)": "Bob",
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.create")).toEqual({
      title: "News",
      text,
      collectionId: team.id,
      publish: true,
    })
  })

  it("warns that a draft in a collection can be opened by its readers", async () => {
    const { setup, secret } = await world()
    const action = await ask(setup, "create_document", {
      title: "Plan",
      text: "x",
      collection_id: secret.id,
      publish: false,
    })
    expect(action.preview.title).toBe("Create a draft in an Outline collection?")
    expect(fieldsOf(action)).toMatchObject({
      Collection: "Board",
      "Visible to": "the members of this collection",
      Note: "Outline 1.13 and earlier let anyone who can read the collection open this draft by its link.",
    })
  })

  it("sends a private draft to outline_create_draft", async () => {
    const { setup } = await world()
    await expect(
      ask(setup, "create_document", { title: "x", text: "y", publish: false }),
    ).rejects.toThrow(
      "give collection_id or parent_document_id; for a private draft use outline_create_draft",
    )
  })
})

describe("changing documents others can see", () => {
  it("shows a collection the account cannot read without failing", async () => {
    const { setup } = await world()
    const closed = setup.fake.addCollection({ name: "Closed", permission: null })
    const shared = setup.fake.addDocument({
      title: "Shared with Ann",
      createdById: BOB.id,
      collectionId: closed.id,
      publishedAt: PUBLISHED,
    })
    setup.fake.memberships.push({ documentId: shared.id, userId: ANN.id })
    const action = await ask(setup, "update_document", { document_id: shared.id, text: "x" })
    expect(fieldsOf(action)).toMatchObject({
      Collection: `a collection this account cannot read (${closed.id})`,
    })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
  })

  it("does not publish when who can see the collection changed while it waited", async () => {
    const { setup, team } = await world()
    const draft = setup.fake.addDocument({ title: "Draft", createdById: ANN.id })
    const action = await ask(setup, "publish_document", {
      document_id: draft.id,
      collection_id: team.id,
    })
    team.permission = null
    team.members.push(ANN.id)
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "who can see the collection changed since it was shown for approval",
    )
    expect(draft.publishedAt).toBeNull()
  })

  it("asks with the document's facts and the new text, then updates at that revision", async () => {
    const { setup, guide } = await world()
    const action = await ask(setup, "update_document", {
      document_id: guide.id,
      text: "new",
      edit_mode: "append",
    })
    expect(action.preview.title).toBe("Change this Outline document?")
    expect(action.preview.body).toBe("new")
    expect(fieldsOf(action)).toMatchObject({
      Document: "Guide",
      Link: `${setup.fake.url}/doc/guide-${guide.urlId}`,
      State: "published",
      Collection: "Team",
      Revision: "7",
      Edit: "append the text",
    })
    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.update")).toEqual({
      id: guide.id,
      text: "new",
      editMode: "append",
      lastRevision: 7,
    })
    expect(guide.text).toBe("old\n\nnew")
  })

  it("does nothing when the document changed while it waited", async () => {
    const { setup, guide } = await world()
    const action = await ask(setup, "update_document", { document_id: guide.id, text: "new" })
    setup.fake.edit(guide.id, "someone else")
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the document changed since it was shown for approval (revision 7, now 8); read it again",
    )
    expect(setup.fake.calls("documents.update")).toEqual([])
  })

  it("asks before publishing a draft and names the collection it goes into", async () => {
    const { setup, team } = await world()
    const draft = setup.fake.addDocument({
      title: "Draft",
      text: `hi @[Bob](mention://m/user/${BOB.id})`,
      createdById: ANN.id,
    })
    const action = await ask(setup, "publish_document", {
      document_id: draft.id,
      collection_id: team.id,
    })
    expect(action.preview.title).toBe("Publish this Outline document?")
    expect(fieldsOf(action)).toMatchObject({
      Document: "Draft",
      State: "private draft",
      "Publish into": "Team",
      "Visible to": "every member of the workspace (not guests)",
      "Mentions (notified)": "Bob",
    })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.update")).toEqual({
      id: draft.id,
      publish: true,
      collectionId: team.id,
      lastRevision: 1,
    })
    expect(draft.publishedAt).not.toBeNull()
  })

  it("needs a collection to publish a draft that has none, and refuses a published one", async () => {
    const { setup, guide } = await world()
    const draft = setup.fake.addDocument({ title: "Draft", createdById: ANN.id })
    await expect(ask(setup, "publish_document", { document_id: draft.id })).rejects.toThrow(
      "the draft is in no collection: give collection_id",
    )
    await expect(ask(setup, "publish_document", { document_id: guide.id })).rejects.toThrow(
      "Guide is already published",
    )
  })

  it("publishes a draft of a collection into that collection only", async () => {
    const { setup, team, secret } = await world()
    const draft = setup.fake.addDocument({
      title: "Plan",
      createdById: ANN.id,
      collectionId: team.id,
    })
    await expect(
      ask(setup, "publish_document", { document_id: draft.id, collection_id: secret.id }),
    ).rejects.toThrow(
      "the draft is in the collection Team, so Outline publishes it there; move it first with outline_move_document",
    )
    const action = await ask(setup, "publish_document", { document_id: draft.id })
    expect(fieldsOf(action)).toMatchObject({ "Publish into": "Team" })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.update")).toEqual({
      id: draft.id,
      publish: true,
      lastRevision: 1,
    })
  })

  it("says that moving a draft into a personal collection publishes it", async () => {
    const { setup, personal } = await world()
    const draft = setup.fake.addDocument({ title: "Draft", createdById: ANN.id })
    const action = await ask(setup, "move_document", {
      document_id: draft.id,
      collection_id: personal.id,
    })
    expect(action.preview.title).toBe("Move this Outline document?")
    expect(fieldsOf(action)).toMatchObject({
      "Move into": "Ann",
      "Visible to": "only you (a personal collection)",
      Note: "Outline publishes a draft that moves into a personal collection.",
    })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.move")).toEqual({ id: draft.id, collectionId: personal.id })
    expect(draft.publishedAt).not.toBeNull()
  })

  it("moves under a parent document into the parent's collection", async () => {
    const { setup, guide, secret } = await world()
    const other = setup.fake.addDocument({
      title: "Other",
      createdById: ANN.id,
      collectionId: secret.id,
      publishedAt: PUBLISHED,
    })
    const action = await ask(setup, "move_document", {
      document_id: other.id,
      parent_document_id: guide.id,
    })
    expect(fieldsOf(action)).toMatchObject({ "Move into": "Team", Under: "Guide" })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(other.parentDocumentId).toBe(guide.id)
  })

  it("archives, restores and moves to the trash, each after asking", async () => {
    const { setup, guide } = await world()
    const archive = await ask(setup, "archive_document", { document_id: guide.id })
    expect(archive.preview.title).toBe("Archive this Outline document?")
    expect((await approve(setup, archive.id)).status.state).toBe("succeeded")
    expect(guide.archivedAt).not.toBeNull()
    const restore = await ask(setup, "restore_document", { document_id: guide.id })
    expect(fieldsOf(restore)).toMatchObject({ State: "published · archived" })
    expect((await approve(setup, restore.id)).status.state).toBe("succeeded")
    expect(guide.archivedAt).toBeNull()
    const trash = await ask(setup, "delete_document", { document_id: guide.id })
    expect(trash.preview.title).toBe("Move this Outline document to the trash?")
    expect((await approve(setup, trash.id)).status.state).toBe("succeeded")
    expect(guide.deletedAt).not.toBeNull()
    expect(setup.fake.bodyOf("documents.delete")).toEqual({ id: guide.id })
    const deleted = setup.ledger.get(trash.id)?.status
    expect(deleted?.state === "succeeded" ? deleted.result : undefined).toMatchObject({
      document: { id: guide.id, title: "Guide", place: "trash" },
    })
    await expect(ask(setup, "archive_document", { document_id: guide.id })).rejects.toThrow(
      "Guide is in the trash",
    )
  })

  it("names the moved document in its result, not one of its children", async () => {
    const { setup, guide, secret } = await world()
    setup.fake.addDocument({
      title: "Child",
      createdById: BOB.id,
      collectionId: guide.collectionId,
      parentDocumentId: guide.id,
      publishedAt: PUBLISHED,
    })
    const action = await ask(setup, "move_document", {
      document_id: guide.urlId,
      collection_id: secret.id,
    })
    const done = await approve(setup, action.id)
    expect(done.status.state === "succeeded" ? done.status.result : undefined).toMatchObject({
      document: { id: guide.id, title: "Guide", collectionId: secret.id },
    })
  })

  it("asks where a document is restored to and who sees it there", async () => {
    const { setup, team, secret } = await world()
    const draft = setup.fake.addDocument({
      title: "Old draft",
      createdById: ANN.id,
      deletedAt: PUBLISHED,
    })
    await expect(ask(setup, "restore_document", { document_id: draft.id })).rejects.toThrow(
      "Old draft was in no collection, and Outline restores a document only into a collection: give collection_id",
    )
    const action = await ask(setup, "restore_document", {
      document_id: draft.id,
      collection_id: secret.id,
    })
    expect(fieldsOf(action)).toMatchObject({
      "Restore into": "Board",
      "Visible to": "the members of this collection",
      Note: "Outline 1.13 and earlier let anyone who can read the collection open this draft by its link.",
    })
    secret.permission = "read"
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "who can see the collection changed since it was shown for approval",
    )
    expect(draft.deletedAt).not.toBeNull()
    const again = await ask(setup, "restore_document", {
      document_id: draft.id,
      collection_id: team.id,
    })
    expect((await approve(setup, again.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.restore")).toEqual({ id: draft.id, collectionId: team.id })
    expect(draft).toMatchObject({ deletedAt: null, collectionId: team.id })
  })

  it("shows the document's own collection when it restores there", async () => {
    const { setup, guide, team } = await world()
    guide.archivedAt = PUBLISHED
    const action = await ask(setup, "restore_document", { document_id: guide.id })
    expect(fieldsOf(action)).toMatchObject({
      "Restore into": "Team",
      "Visible to": "every member of the workspace (not guests)",
    })
    expect((await approve(setup, action.id)).status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("documents.restore")).toEqual({ id: guide.id })
    expect(guide.collectionId).toBe(team.id)
  })

  it("refuses to restore into a collection the account cannot read", async () => {
    const { setup, guide } = await world()
    guide.deletedAt = PUBLISHED
    const closed = setup.fake.addCollection({ name: "Closed", permission: null })
    await expect(
      ask(setup, "restore_document", { document_id: guide.id, collection_id: closed.id }),
    ).rejects.toThrow(
      `this account cannot read the collection ${closed.id}, or it is gone; give another collection_id`,
    )
  })

  it("names the groups a mention notifies", async () => {
    const { setup, guide } = await world()
    const action = await ask(setup, "update_document", {
      document_id: guide.id,
      text: `@[Design](mention://m1/group/g1) and @[Bob](mention://m2/user/${BOB.id} "card")`,
    })
    expect(fieldsOf(action)).toMatchObject({ "Mentions (notified)": "Design (group), Bob" })
  })

  it("refuses to restore a document that is neither archived nor in the trash", async () => {
    const { setup, guide } = await world()
    await expect(ask(setup, "restore_document", { document_id: guide.id })).rejects.toThrow(
      "Guide is neither archived nor in the trash",
    )
  })
})
