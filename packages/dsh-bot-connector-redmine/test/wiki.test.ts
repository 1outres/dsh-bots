import { describe, expect, it } from "vitest"
import { ANN } from "./support/fake-redmine"
import {
  actionResult,
  approve,
  ask,
  failureOf,
  fakeWikiPage,
  fieldsOf,
  redmineSetup,
} from "./support/setup"

async function world() {
  const setup = await redmineSetup()
  await setup.ready()
  return setup
}

describe("writing a wiki page", () => {
  it("asks before a new page, then creates it", async () => {
    const setup = await world()
    const action = await ask(setup, "write_wiki_page", {
      project: "website",
      title: "GuidesDeploy",
      text: "Run the deploy. Ask @ann first.",
      comments: "First draft",
    })
    expect(action.preview.title).toBe("Write this Redmine wiki page?")
    expect(action.preview.body).toBe("Run the deploy. Ask @ann first.")
    expect(fieldsOf(action)).toMatchObject({
      Project: "Website",
      Page: "GuidesDeploy",
      "Current version": "a new page",
      "Mentions (notified)": "@ann",
      Emails: "Redmine may email the project members and watchers",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/projects/website/wiki/GuidesDeploy.json")).toEqual({
      wiki_page: { text: "Run the deploy. Ask @ann first.", comments: "First draft" },
    })
    const page = setup.fake.wikiPages.get("1:GuidesDeploy")
    expect(page?.version).toBe(1)
    expect(page?.text).toBe("Run the deploy. Ask @ann first.")
    expect(actionResult(done).text).toBe(
      `Wrote wiki page GuidesDeploy (version 1) in Website: ${setup.fake.url}/projects/website/wiki/GuidesDeploy`,
    )
  })

  it("asks before a change, sends the version it showed, and shows the new version", async () => {
    const setup = await world()
    const action = await ask(setup, "write_wiki_page", {
      project: "website",
      title: "Start",
      text: "New words.",
    })
    expect(fieldsOf(action)).toMatchObject({ "Current version": "1" })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.bodyOf("PUT", "/projects/website/wiki/Start.json")).toEqual({
      wiki_page: { text: "New words.", version: 1 },
    })
    expect(setup.fake.wikiPages.get("1:Start")?.version).toBe(2)
    expect(actionResult(done).text).toBe(
      `Wrote wiki page Start (version 2) in Website: ${setup.fake.url}/projects/website/wiki/Start`,
    )
  })

  it("refuses to change a page that someone else changed", async () => {
    const setup = await world()
    const action = await ask(setup, "write_wiki_page", {
      project: "website",
      title: "Start",
      text: "New words.",
    })
    fakeWikiPage(setup, "1:Start").version = 5
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the wiki page changed since it was shown for approval (version 1, now 5); read it again",
    )
    expect(setup.fake.wikiPages.get("1:Start")?.text).toBe("Welcome to the project wiki.")
  })

  it("refuses to create a page that someone made while it waited", async () => {
    const setup = await world()
    const action = await ask(setup, "write_wiki_page", {
      project: "website",
      title: "GuidesDeploy",
      text: "Run the deploy.",
    })
    setup.fake.addWikiPage({ projectId: 1, title: "GuidesDeploy", authorId: ANN.id })
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe("someone made this wiki page while it waited; read it again")
    expect(setup.fake.wikiPages.get("1:GuidesDeploy")?.text).toBe("")
  })

  it("shows Redmine's 409 when the page changed after the check", async () => {
    const setup = await world()
    const action = await ask(setup, "write_wiki_page", {
      project: "website",
      title: "Start",
      text: "New words.",
    })
    setup.fake.fail("/projects/website/wiki/Start.json", { status: 409 }, "PUT")
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "Redmine: someone else changed this page. Read it again, then change it.",
    )
  })
})

describe("deleting a wiki page", () => {
  it("asks with the child pages that stay, then deletes the page and keeps the children", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_wiki_page", { project: "website", title: "Start" })
    expect(action.preview.title).toBe("Delete this Redmine wiki page?")
    expect(fieldsOf(action)).toMatchObject({
      Project: "Website",
      Page: "Start",
      "Current version": "1",
      "Child pages (kept without a parent)": "1",
    })

    const done = await approve(setup, action.id)
    expect(done.status.state).toBe("succeeded")
    expect(setup.fake.wikiPages.has("1:Start")).toBe(false)
    expect(setup.fake.wikiPages.get("1:GuidesSetup")?.parentTitle).toBeNull()
    expect(actionResult(done).text).toBe(
      `Deleted wiki page Start (version 1) in Website: ${setup.fake.url}/projects/website/wiki/Start`,
    )
  })

  it("refuses to delete a page whose child pages changed while it waited", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_wiki_page", { project: "website", title: "Start" })
    setup.fake.addWikiPage({
      projectId: 1,
      title: "GuidesNew",
      authorId: ANN.id,
      parentTitle: "Start",
    })
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the child pages changed since it was shown for approval (1, now 2); read it again",
    )
    expect(setup.fake.wikiPages.has("1:Start")).toBe(true)
  })

  it("refuses to delete a page that someone else changed", async () => {
    const setup = await world()
    const action = await ask(setup, "delete_wiki_page", { project: "website", title: "Start" })
    fakeWikiPage(setup, "1:Start").version = 4
    const done = await approve(setup, action.id)
    expect(failureOf(done)).toBe(
      "the wiki page changed since it was shown for approval (version 1, now 4); read it again",
    )
    expect(setup.fake.wikiPages.has("1:Start")).toBe(true)
  })
})

describe("a wiki page title Redmine does not allow", () => {
  it("is refused before any request, when the page is written or deleted", async () => {
    const setup = await world()
    const asked = setup.fake.seen.length
    await expect(
      ask(setup, "write_wiki_page", {
        project: "website",
        title: "Release Notes",
        text: "The new words.",
      }),
    ).rejects.toThrow(
      "a Redmine wiki page title cannot hold , . / ? ; | or a space; write _ in place of a space",
    )
    await expect(
      ask(setup, "delete_wiki_page", { project: "website", title: "Setup v1.2" }),
    ).rejects.toThrow("a Redmine wiki page title cannot hold")
    expect(setup.fake.seen.length).toBe(asked)
  })
})
