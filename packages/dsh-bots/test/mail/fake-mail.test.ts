import { afterEach, describe, expect, it } from "vitest"
import { withImap } from "../../src/mail/imap/session"
import { parseMessage } from "../../src/mail/mime/parse"
import { BOT, mail, startFakeMail } from "./support/fake-mail"

const signal = () => new AbortController().signal
const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function world(options: Parameters<typeof startFakeMail>[0] = {}) {
  const started = await startFakeMail(options)
  closers.push(() => started.fake.close())
  return started
}

const RAW = mail([
  "X-Pm-Origin: internal",
  "X-Pm-Internal-Id: forged==",
  "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=proton.me",
  "Authentication-Results: mx.google.com; dmarc=pass header.from=example.com",
  "From: Ann <ann@example.com>",
  "Subject: Hi",
  "",
  "x",
])

const fieldsOf = async (raw: string | undefined) =>
  (await parseMessage(new TextEncoder().encode(raw ?? ""))).message.fields

describe("the fake mail server in Proton mode", () => {
  it("strips forged Proton headers from external mail and writes its own", async () => {
    const { fake } = await world()
    fake.deliverExternal(BOT.username, RAW, { dmarc: "fail" })
    const fields = await fieldsOf(fake.store.list(BOT.username, "INBOX")[0]?.raw)
    expect(
      fields.filter(
        (field) => field.name.startsWith("x-pm-") || field.name === "authentication-results",
      ),
    ).toEqual([
      { name: "x-pm-internal-id", value: "fake-1==" },
      {
        name: "authentication-results",
        value: "mail.protonmail.ch; dmarc=fail (p=quarantine dis=none) header.from=example.com",
      },
      {
        name: "authentication-results",
        value: "mail.protonmail.ch; spf=pass smtp.mailfrom=example.com",
      },
      { name: "x-pm-origin", value: "external" },
      { name: "x-pm-content-encryption", value: "on-delivery" },
      {
        name: "authentication-results",
        value: "mx.google.com; dmarc=pass header.from=example.com",
      },
    ])
  })

  it("keeps a message in one folder, Starred as the flagged mail, and deletes for good from Trash", async () => {
    const { fake, access } = await world()
    fake.deliverInternal(BOT.username, RAW)
    await withImap(access, signal(), async (imap) => {
      await imap.create("Folders/Work")
      await imap.open("INBOX", "write")
      await imap.copy([1], "Folders/Work")
      expect(await imap.search({})).toEqual([])
      await imap.open("Folders/Work", "write")
      await imap.addFlags([1], ["\\Flagged"])
      expect(fake.store.list(BOT.username, "Starred")).toHaveLength(1)
      await imap.removeFlags([1], ["\\Flagged"])
      expect(fake.store.list(BOT.username, "Starred")).toHaveLength(0)
      await imap.move([1], "Trash")
      await imap.open("Trash", "write")
      await imap.expunge([1])
    })
    expect(fake.store.list(BOT.username, "All Mail")).toHaveLength(0)
  })

  it("marks the sent copy internal and refuses a From header that is not the account's", async () => {
    const { fake, access } = await world()
    const { submit } = await import("../../src/mail/smtp/submit")
    const raw = (from: string) =>
      new TextEncoder().encode(mail([`From: ${from}`, "To: bot@proton.me", "Subject: s", "", "b"]))
    await submit(
      access,
      { from: BOT.username, recipients: [BOT.username], raw: raw(BOT.username) },
      signal(),
    )
    const [copy] = fake.store.list(BOT.username, "Sent")
    expect((await fieldsOf(copy?.raw)).find((field) => field.name === "x-pm-origin")?.value).toBe(
      "internal",
    )
    expect(fake.store.list(BOT.username, "INBOX").map((item) => item.key)).toEqual([copy?.key])
    await expect(
      submit(
        access,
        { from: BOT.username, recipients: ["a@example.com"], raw: raw("ceo@example.com") },
        signal(),
      ),
    ).rejects.toThrow("From header")
  })

  it("keeps a saved draft as Bridge does: no reply headers, and its own internal reference", async () => {
    const { fake, access } = await world()
    const draft = mail([
      "X-Pm-Origin: external",
      "From: bot@proton.me",
      "To: ann@example.com",
      "Subject: Re: Question",
      "In-Reply-To: <q1@example.com>",
      "References: <q0@example.com> <q1@example.com>",
      "",
      "answer",
    ])
    await withImap(access, signal(), (imap) =>
      imap.append("Drafts", new TextEncoder().encode(draft), ["\\Draft", "\\Seen"]),
    )
    const [stored] = fake.store.list(BOT.username, "Drafts")
    const id = `fake-${stored?.key}==`
    expect(await fieldsOf(stored?.raw)).toEqual([
      { name: "x-pm-internal-id", value: id },
      { name: "references", value: `<${id}@protonmail.internalid>` },
      { name: "x-pm-origin", value: "internal" },
      { name: "x-pm-content-encryption", value: "on-compose" },
      { name: "from", value: "bot@proton.me" },
      { name: "to", value: "ann@example.com" },
      { name: "subject", value: "Re: Question" },
    ])
    expect(stored?.raw.endsWith("\r\n\r\nanswer\r\n")).toBe(true)
  })

  it("deletes a draft that a sent message names in its References, as Bridge's SMTP does", async () => {
    const { fake, access } = await world()
    const saved = (subject: string) =>
      withImap(access, signal(), (imap) =>
        imap.append(
          "Drafts",
          new TextEncoder().encode(mail(["From: bot@proton.me", `Subject: ${subject}`, "", "x"])),
          ["\\Draft"],
        ),
      )
    await saved("kept")
    await saved("sent")
    const [kept, sent] = fake.store.list(BOT.username, "Drafts")
    const { submit } = await import("../../src/mail/smtp/submit")
    await submit(
      access,
      {
        from: BOT.username,
        recipients: ["ann@example.com"],
        raw: new TextEncoder().encode(
          mail([
            "From: bot@proton.me",
            "To: ann@example.com",
            "Subject: sent",
            `References: <other@example.com> <fake-${sent?.key}==@protonmail.internalid>`,
            "",
            "x",
          ]),
        ),
      },
      signal(),
    )
    expect(fake.store.list(BOT.username, "Drafts").map((item) => item.key)).toEqual([kept?.key])
    expect(fake.store.list(BOT.username, "All Mail").map((item) => item.key)).not.toContain(
      sent?.key,
    )
  })
})

describe("the fake mail server in plain mode", () => {
  it("keeps a saved draft as it was given", async () => {
    const { fake, access } = await world({ mode: "plain" })
    const draft = mail([
      "From: bot@proton.me",
      "In-Reply-To: <q1@example.com>",
      "Subject: s",
      "",
      "x",
    ])
    await withImap(access, signal(), (imap) =>
      imap.append("Drafts", new TextEncoder().encode(draft), ["\\Draft"]),
    )
    expect(fake.store.list(BOT.username, "Drafts")[0]?.raw).toBe(draft)
  })
})
