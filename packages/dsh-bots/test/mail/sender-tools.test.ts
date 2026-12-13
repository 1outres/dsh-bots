import { afterEach, describe, expect, it } from "vitest"
import type { FakeDelivery, FakeMail } from "../../../../dev/fake-mail/index.js"
import { parseMessage } from "../../src/mail/mime/parse"
import {
  approve,
  ask,
  decide,
  FOLDERS,
  fieldsOf,
  type MailSetup,
  mailSetup,
  resultOf,
  run,
  signIn,
} from "./support/connector"
import { BOT, mail, startFakeMail } from "./support/fake-mail"

const ALIAS = "bot.alias@pm.me"
const MAIN = BOT.username

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function world(): Promise<{ fake: FakeMail; setup: MailSetup }> {
  const started = await startFakeMail()
  closers.push(() => started.fake.close())
  const setup = mailSetup(started.access)
  await signIn(setup)
  return { fake: started.fake, setup }
}

const external = (to: string, subject: string, id: string) =>
  mail([
    "X-Pm-Origin: external",
    "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=example.com",
    "From: Ann <ann@example.com>",
    `To: ${to}`,
    `Subject: ${subject}`,
    "Date: Fri, 27 Nov 2026 10:00:00 +0000",
    `Message-ID: <${id}@example.com>`,
    "",
    `Text of ${subject}.`,
  ])

const idOf = (delivered: FakeDelivery) => `INBOX:${delivered.uidValidity}:${delivered.uid}`

const draftFrom = async (fake: FakeMail) => {
  const stored = fake.store.list(BOT.username, "Drafts").at(-1)
  const parsed = await parseMessage(new TextEncoder().encode(stored?.raw ?? ""))
  return parsed.message.from
}

describe("choosing the sender address", () => {
  it("sends from the address in from, and the preview shows it", async () => {
    const { fake, setup } = await world()
    const action = await ask(setup, "send", {
      from: ALIAS,
      to: ["bob@example.com"],
      subject: "Report",
      body: "Done.",
    })
    expect(fieldsOf(action)).toMatchObject({ From: ALIAS })
    const done = await approve(setup, action.id)
    expect(done?.status.state).toBe("succeeded")
    expect(fake.submissions.at(-1)?.from).toBe(ALIAS)
  })

  it("refuses an address that is not an address of the account", async () => {
    const { setup } = await world()
    await expect(
      run(setup, "create_draft", { from: "x@y.z", subject: "s", body: "b" }),
    ).rejects.toThrow(
      "x@y.z is not an address of this account; use one of: bot@proton.me, bot.alias@pm.me",
    )
    await expect(
      ask(setup, "send", { from: "x@y.z", to: ["bob@example.com"], subject: "s", body: "b" }),
    ).rejects.toThrow("x@y.z is not an address of this account")
  })

  it("replies from the address the original mail was sent to, and leaves out every own address", async () => {
    const { fake, setup } = await world()
    const delivered = fake.deliver(
      BOT.username,
      external(`${ALIAS}, bob@example.com`, "Lunch?", "l1"),
    )
    const { action, done } = await decide(setup, "reply", {
      message_id: idOf(delivered),
      body: "Yes.",
      reply_all: true,
      quote: false,
    })
    expect(fieldsOf(action)).toMatchObject({
      From: ALIAS,
      To: "Ann <ann@example.com>, bob@example.com",
    })
    expect(fieldsOf(action)).not.toHaveProperty("Cc")
    expect(done?.status.state).toBe("succeeded")
    expect(fake.submissions.at(-1)?.from).toBe(ALIAS)
  })

  it("replies from an explicit address, and takes the main address when two own addresses are in the original", async () => {
    const { fake, setup } = await world()
    const one = fake.deliver(BOT.username, external("ann@example.com", "Plain", "p1"))
    const explicit = await decide(setup, "reply", {
      from: ALIAS,
      message_id: idOf(one),
      body: "Yes.",
      reply_all: false,
      quote: false,
    })
    expect(fieldsOf(explicit.action)).toMatchObject({ From: ALIAS })
    expect(fake.submissions.at(-1)?.from).toBe(ALIAS)
    const two = fake.deliver(BOT.username, external(`${MAIN}, ${ALIAS}`, "Both", "b1"))
    const both = await decide(setup, "reply", {
      message_id: idOf(two),
      body: "Yes.",
      reply_all: false,
      quote: false,
    })
    expect(fieldsOf(both.action)).toMatchObject({ From: MAIN })
    expect(fake.submissions.at(-1)?.from).toBe(MAIN)
  })

  it("forwards from the address the original mail was sent to", async () => {
    const { fake, setup } = await world()
    const delivered = fake.deliver(BOT.username, external(ALIAS, "Fwd", "f1"))
    const { action, done } = await decide(setup, "forward", {
      message_id: idOf(delivered),
      to: ["gina@example.org"],
      include_attachments: false,
    })
    expect(fieldsOf(action)).toMatchObject({ From: ALIAS })
    expect(done?.status.state).toBe("succeeded")
    expect(fake.submissions.at(-1)?.from).toBe(ALIAS)
    const fromMain = await decide(setup, "forward", {
      from: MAIN,
      message_id: idOf(delivered),
      to: ["gina@example.org"],
      include_attachments: false,
    })
    expect(fieldsOf(fromMain.action)).toMatchObject({ From: MAIN })
    expect(fake.submissions.at(-1)?.from).toBe(MAIN)
  })

  it("saves a new draft from the main address by default and from an explicit address", async () => {
    const { fake, setup } = await world()
    await run(setup, "create_draft", { to: ["bob@example.com"], subject: "One", body: "b" })
    expect(await draftFrom(fake)).toBe(MAIN)
    await run(setup, "create_draft", {
      from: ALIAS,
      to: ["bob@example.com"],
      subject: "Two",
      body: "b",
    })
    expect(await draftFrom(fake)).toBe(ALIAS)
  })

  it("saves a reply draft from the address of the original", async () => {
    const { fake, setup } = await world()
    const delivered = fake.deliver(BOT.username, external(ALIAS, "Question", "q1"))
    await run(setup, "create_draft", {
      subject: "Re: Question",
      body: "answer",
      reply_to_message_id: idOf(delivered),
    })
    expect(await draftFrom(fake)).toBe(ALIAS)
  })

  it("replaces a draft and chooses the address again", async () => {
    const { fake, setup } = await world()
    const created = await run(setup, "create_draft", {
      from: ALIAS,
      to: ["bob@example.com"],
      subject: "One",
      body: "b",
    })
    const draftId = resultOf<{ id: string }>(created).id
    const replaced = await run(setup, "update_draft", {
      draft_id: draftId,
      subject: "Two",
      body: "c",
    })
    expect(await draftFrom(fake)).toBe(MAIN)
    await run(setup, "update_draft", {
      draft_id: resultOf<{ id: string }>(replaced).id,
      from: ALIAS,
      subject: "Three",
      body: "d",
    })
    expect(await draftFrom(fake)).toBe(ALIAS)
  })

  it("refuses a main address that is not one of the account's addresses", async () => {
    const started = await startFakeMail()
    closers.push(() => started.fake.close())
    const setup = mailSetup(started.access, FOLDERS, ["bot.alias@pm.me"])
    await signIn(setup)
    await expect(run(setup, "list_addresses")).rejects.toThrow(
      "the main address bot@proton.me is not an address of this account; use one of: bot.alias@pm.me",
    )
  })

  it("lists the addresses the bot can send from, with the main address marked", async () => {
    const { setup } = await world()
    const listed = await run(setup, "list_addresses")
    expect(listed.text).toContain("- bot@proton.me (main)\n- bot.alias@pm.me")
    expect(resultOf<{ addresses: string[]; main: string }>(listed)).toEqual({
      addresses: ["bot@proton.me", "bot.alias@pm.me"],
      main: "bot@proton.me",
    })
  })
})
