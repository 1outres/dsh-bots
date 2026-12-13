import { afterEach, describe, expect, it } from "vitest"
import { OTHER_CERTIFICATE, OTHER_KEY } from "../../../../dev/fake-mail/index.js"
import manifest from "../../package.json" with { type: "json" }
import { MailServerError } from "../../src/mail/access/mailbox"
import { openImap, withImap } from "../../src/mail/imap/session"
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

const MESSAGE = (subject: string, id: string) =>
  mail([
    "From: Ann <ann@example.com>",
    "To: bot@proton.me",
    `Subject: ${subject}`,
    `Message-ID: <${id}@example.com>`,
    "",
    `Body of ${subject}`,
  ])

describe("the IMAP session", () => {
  it("logs in over STARTTLS with the pinned certificate, names itself dsh-bots and lists the folders", async () => {
    const { fake, access } = await world()
    const folders = await withImap(access, signal(), (imap) => imap.folders())
    expect(folders.map((folder) => folder.path).sort()).toEqual([
      "All Mail",
      "Archive",
      "Drafts",
      "Folders",
      "INBOX",
      "Labels",
      "Sent",
      "Spam",
      "Starred",
      "Trash",
    ])
    expect(folders.find((folder) => folder.path === "Spam")).toMatchObject({
      attributes: ["\\Junk"],
      selectable: true,
      delimiter: "/",
    })
    expect(folders.find((folder) => folder.path === "Labels")?.selectable).toBe(false)
    expect(fake.clientIds[0]).toMatchObject({ name: "dsh-bots", version: manifest.version })
    expect(fake.commands.map((entry) => entry.command)).toContain("STARTTLS")
  })

  it("also speaks implicit TLS", async () => {
    const { access } = await world({ tls: "implicit" })
    const opened = await withImap(access, signal(), (imap) => imap.open("INBOX", "read"))
    expect(opened).toMatchObject({ path: "INBOX", exists: 0, uidNext: 1 })
  })

  it("refuses a server whose certificate is not the pinned one", async () => {
    const { access } = await world({ certificate: OTHER_CERTIFICATE, key: OTHER_KEY })
    const failure = await openImap(access, signal()).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(MailServerError)
    expect(failure).toMatchObject({ problem: "certificate" })
  })

  it("refuses to log in when the server offers no STARTTLS", async () => {
    const { fake, access } = await world({ tls: "none" })
    await expect(openImap(access, signal())).rejects.toMatchObject({ problem: "tls" })
    expect(fake.commands.map((entry) => entry.command)).not.toContain("AUTHENTICATE")
    expect(fake.commands.map((entry) => entry.command)).not.toContain("LOGIN")
  })

  it("refuses an implicit TLS server whose certificate is not the pinned one", async () => {
    const { access } = await world({
      tls: "implicit",
      certificate: OTHER_CERTIFICATE,
      key: OTHER_KEY,
    })
    await expect(openImap(access, signal())).rejects.toMatchObject({ problem: "certificate" })
  })

  it("refuses to delete single messages on a server without UIDPLUS", async () => {
    const { fake, access } = await world({ withoutCapabilities: ["UIDPLUS"] })
    fake.deliver(BOT.username, MESSAGE("One", "one"))
    await withImap(access, signal(), async (imap) => {
      await imap.open("INBOX", "write")
      await expect(imap.expunge([1])).rejects.toThrow("UIDPLUS")
    })
    expect(fake.store.list(BOT.username, "INBOX")).toHaveLength(1)
  })

  it("refuses to read a message larger than the limit", async () => {
    const { fake, access } = await world()
    fake.deliver(BOT.username, MESSAGE("Big", "big"))
    await withImap(access, signal(), async (imap) => {
      await imap.open("INBOX", "read")
      await expect(imap.source(1, 10)).rejects.toThrow("larger than")
      expect(new TextDecoder().decode((await imap.source(1, 10_000))?.raw)).toContain("Body of Big")
    })
  })

  it("reports a refused login", async () => {
    const { access } = await world()
    const failure = await openImap({ ...access, password: "wrong" }, signal()).catch(
      (error: unknown) => error,
    )
    expect(failure).toMatchObject({ problem: "login" })
  })

  it("searches, fetches, flags, copies, moves, deletes and appends", async () => {
    const started = await world()
    started.fake.deliver(BOT.username, MESSAGE("Invoice 7", "Invoice7"), {
      internalDate: new Date("2026-11-20T10:00:00Z"),
    })
    started.fake.deliver(BOT.username, MESSAGE("Lunch", "Lunch"), {
      internalDate: new Date("2026-11-28T10:00:00Z"),
    })
    started.fake.deliver(BOT.username, MESSAGE("請求書", "seikyu"), { flags: ["\\Seen"] })
    await withImap(started.access, signal(), async (imap) => {
      const inbox = await imap.open("INBOX", "write")
      expect(inbox).toMatchObject({ exists: 3, uidNext: 4 })
      expect(await imap.search({})).toEqual([1, 2, 3])
      expect(await imap.search({ subject: "invoice" })).toEqual([1])
      expect(await imap.search({ subject: "請求書" })).toEqual([3])
      expect(await imap.search({ unread: true })).toEqual([1, 2])
      expect(await imap.search({ since: Date.UTC(2026, 10, 25) })).toEqual([2, 3])
      expect(await imap.search({ before: Date.UTC(2026, 10, 25) })).toEqual([1])
      expect(await imap.search({ body: "body of lunch" })).toEqual([2])
      expect(await imap.search({ uids: { from: 2 } })).toEqual([2, 3])
      expect(
        await imap.search({
          anyHeader: [
            { name: "Message-ID", value: "<Lunch@example.com>" },
            { name: "Message-ID", value: "<Invoice7@example.com>" },
          ],
        }),
      ).toEqual([1, 2])
      const [header] = await imap.headers([2])
      expect(header?.uid).toBe(2)
      expect(new TextDecoder().decode(header?.raw)).toContain("Subject: Lunch\r\n")
      expect(new TextDecoder().decode(header?.raw)).not.toContain("Body of")
      expect(header?.internalDate).toBe(Date.parse("2026-11-28T10:00:00Z"))
      const source = await imap.source(2, 1_000_000)
      expect(new TextDecoder().decode(source?.raw)).toContain("Body of Lunch")
      expect(source?.flags).not.toContain("\\Seen")
      expect(await imap.source(99, 1_000_000)).toBeUndefined()
      await imap.addFlags([1, 2], ["\\Seen", "\\Flagged"])
      await imap.removeFlags([2], ["\\Flagged"])
      expect((await imap.headers([1, 2])).map((message) => message.flags)).toEqual([
        ["\\Seen", "\\Flagged"],
        ["\\Seen"],
      ])
      await imap.create("Labels/Work")
      await imap.copy([1], "Labels/Work")
      await imap.move([2], "Archive")
      expect(await imap.search({})).toEqual([1, 3])
      await imap.expunge([3])
      expect(await imap.search({})).toEqual([1])
      const appended = await imap.append(
        "Drafts",
        new TextEncoder().encode(MESSAGE("Draft one", "draft1")),
        ["\\Draft", "\\Seen"],
      )
      expect(appended).toMatchObject({ uid: 1 })
      await imap.create("Folders/Projects")
      await imap.rename("Folders/Projects", "Folders/Done")
      await imap.delete("Folders/Done")
    })
    expect(started.fake.store.list(BOT.username, "Labels/Work").map((item) => item.uid)).toEqual([
      1,
    ])
    expect(started.fake.store.list(BOT.username, "Archive")).toHaveLength(1)
    expect(started.fake.store.list(BOT.username, "Drafts")[0]?.flags).toEqual(["\\Draft", "\\Seen"])
    const names = await withImap(started.access, signal(), (imap) => imap.folders())
    expect(names.map((folder) => folder.path)).toContain("Labels/Work")
    expect(names.map((folder) => folder.path)).not.toContain("Folders/Done")
  })

  it("names a failed operation instead of passing silently", async () => {
    const { access } = await world()
    await withImap(access, signal(), async (imap) => {
      await expect(imap.open("Nope", "read")).rejects.toBeInstanceOf(MailServerError)
      await expect(imap.create("Elsewhere")).rejects.toThrow()
    })
  })
})
