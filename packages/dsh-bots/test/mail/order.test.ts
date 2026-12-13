import type { BotConnectorConnection } from "@loutres/dsh-bot-core"
import { afterEach, describe, expect, it } from "vitest"
import type { MailAccount } from "../../src/mail/access/mailbox"
import { mailSetup, resultOf, run, signIn } from "./support/connector"
import { BOT, mail, startFakeMail } from "./support/fake-mail"

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function world() {
  const started = await startFakeMail()
  closers.push(() => started.fake.close())
  const setup = mailSetup(started.access)
  const record = await signIn(setup)
  const connection: BotConnectorConnection<MailAccount> = {
    info: { ...record, account: record.account } as never,
    access: setup.account,
  }
  return { fake: started.fake, setup, connection }
}

const at = (day: number) => new Date(Date.UTC(2026, 10, day, 9, 0, 0))

const EXTERNAL = (subject: string, id: string, extra: readonly string[] = []) =>
  mail([
    "X-Pm-Origin: external",
    "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=example.com",
    "From: Ann <ann@example.com>",
    "To: bot@proton.me",
    `Subject: ${subject}`,
    `Message-ID: <${id}@example.com>`,
    ...extra,
    "",
    "x",
  ])

describe("the order of mail", () => {
  it("searches newest first by the date of the mail, not by its UID, across pages", async () => {
    const { fake, setup } = await world()
    fake.deliver(BOT.username, EXTERNAL("Late", "late"), { internalDate: at(20) })
    fake.deliver(BOT.username, EXTERNAL("Early", "early"), { internalDate: at(1) })
    fake.deliver(BOT.username, EXTERNAL("Middle", "middle"), { internalDate: at(10) })
    type Page = { messages: { subject: string }[]; nextPageToken: string | null }
    const first = resultOf<Page>(await run(setup, "search", { max_results: 2 }))
    expect(first.messages.map((message) => message.subject)).toEqual(["Late", "Middle"])
    const second = resultOf<Page>(
      await run(setup, "search", { max_results: 2, page_token: first.nextPageToken }),
    )
    expect(second.messages.map((message) => message.subject)).toEqual(["Early"])
    expect(second.nextPageToken).toBeNull()
  })

  it("does not repeat or skip mail on the next page when new mail arrives", async () => {
    const { fake, setup } = await world()
    fake.deliver(BOT.username, EXTERNAL("A", "a"), { internalDate: at(3) })
    fake.deliver(BOT.username, EXTERNAL("B", "b"), { internalDate: at(2) })
    fake.deliver(BOT.username, EXTERNAL("C", "c"), { internalDate: at(1) })
    type Page = { messages: { subject: string }[]; nextPageToken: string | null }
    const first = resultOf<Page>(await run(setup, "search", { max_results: 1 }))
    fake.deliver(BOT.username, EXTERNAL("New", "new"), { internalDate: at(4) })
    const second = resultOf<Page>(
      await run(setup, "search", { max_results: 5, page_token: first.nextPageToken }),
    )
    expect(second.messages.map((message) => message.subject)).toEqual(["B", "C"])
  })

  it("lists drafts newest first by their date", async () => {
    const { fake, setup } = await world()
    const draft = (subject: string, day: number) =>
      fake.deliver(
        BOT.username,
        mail(["From: bot@proton.me", "To: x@example.com", `Subject: ${subject}`, "", "d"]),
        {
          folder: "Drafts",
          flags: ["\\Draft"],
          internalDate: at(day),
        },
      )
    draft("Newer", 9)
    draft("Older", 2)
    draft("Newest", 15)
    const listed = resultOf<{ drafts: { subject: string }[] }>(await run(setup, "list_drafts"))
    expect(listed.drafts.map((each) => each.subject)).toEqual(["Newest", "Newer", "Older"])
  })

  it("keeps the newest messages of a long thread by their date", async () => {
    const { fake, setup } = await world()
    fake.deliver(BOT.username, EXTERNAL("Root", "root"), { internalDate: at(30) })
    for (let n = 1; n <= 52; n += 1) {
      fake.deliver(
        BOT.username,
        EXTERNAL(`Re ${n}`, `re${n}`, ["References: <root@example.com>"]),
        {
          internalDate: new Date(at(1).getTime() + n * 60_000),
        },
      )
    }
    const [root] = fake.store.list(BOT.username, "INBOX")
    const uidValidity = fake.store.status(BOT.username, "INBOX").uidValidity
    const thread = resultOf<{ messages: { subject: string }[] }>(
      await run(setup, "get_thread", { message_id: `INBOX:${uidValidity}:${root?.uid}` }),
    )
    const subjects = thread.messages.map((message) => message.subject)
    expect(subjects).toHaveLength(50)
    expect(subjects.at(-1)).toBe("Root")
    expect(subjects).not.toContain("Re 1")
    expect(subjects).not.toContain("Re 2")
    expect(subjects).not.toContain("Re 3")
  })

  it("scans the newest sent mail by date when it reads recipients", async () => {
    const { fake, setup, connection } = await world()
    const sent = (to: string, day: number) =>
      fake.deliver(
        BOT.username,
        mail(["From: bot@proton.me", `To: ${to}`, "Subject: s", "", "x"]),
        {
          folder: "Sent",
          internalDate: at(day),
        },
      )
    sent("new@example.com", 20)
    sent("old@example.com", 1)
    const found = await setup.connector.senders?.recipients({
      connection,
      limit: 1,
      signal: new AbortController().signal,
    })
    expect(found?.recipients.map((each) => each.address)).toEqual(["new@example.com"])
  })
})
