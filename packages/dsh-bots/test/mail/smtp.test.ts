import { afterEach, describe, expect, it } from "vitest"
import { OTHER_CERTIFICATE, OTHER_KEY } from "../../../../dev/fake-mail/index.js"
import { submit } from "../../src/mail/smtp/submit"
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

const RAW = new TextEncoder().encode(
  mail(["From: bot@proton.me", "To: ann@example.com", "Subject: Hi", "", "Hello.", ".dot line"]),
)

describe("SMTP submission", () => {
  it("sends the raw message to the envelope's recipients over STARTTLS with the pinned certificate", async () => {
    const { fake, access } = await world()
    const result = await submit(
      access,
      { from: "bot@proton.me", recipients: ["ann@example.com", "hidden@example.org"], raw: RAW },
      signal(),
    )
    expect(result).toMatchObject({
      accepted: ["ann@example.com", "hidden@example.org"],
      rejected: [],
    })
    expect(fake.submissions).toEqual([
      {
        username: BOT.username,
        from: "bot@proton.me",
        recipients: ["ann@example.com", "hidden@example.org"],
        raw: new TextDecoder().decode(RAW),
      },
    ])
  })

  it("also speaks implicit TLS and tells which recipients the server refused", async () => {
    const { access } = await world({ tls: "implicit" })
    const result = await submit(
      access,
      { from: "bot@proton.me", recipients: ["ann@example.com", "x@rejected.example"], raw: RAW },
      signal(),
    )
    expect(result).toMatchObject({
      accepted: ["ann@example.com"],
      rejected: ["x@rejected.example"],
    })
  })

  it("refuses an unpinned certificate and a wrong password", async () => {
    const other = await world({ certificate: OTHER_CERTIFICATE, key: OTHER_KEY })
    await expect(
      submit(
        other.access,
        { from: "bot@proton.me", recipients: ["a@example.com"], raw: RAW },
        signal(),
      ),
    ).rejects.toMatchObject({ problem: "certificate" })
    const { access } = await world()
    await expect(
      submit(
        { ...access, password: "wrong" },
        { from: "bot@proton.me", recipients: ["a@example.com"], raw: RAW },
        signal(),
      ),
    ).rejects.toMatchObject({ problem: "login" })
  })

  it("refuses a server without STARTTLS and an implicit TLS server with another certificate", async () => {
    const plain = await world({ tls: "none" })
    await expect(
      submit(
        plain.access,
        { from: "bot@proton.me", recipients: ["a@example.com"], raw: RAW },
        signal(),
      ),
    ).rejects.toMatchObject({ problem: "tls" })
    const other = await world({ tls: "implicit", certificate: OTHER_CERTIFICATE, key: OTHER_KEY })
    await expect(
      submit(
        other.access,
        { from: "bot@proton.me", recipients: ["a@example.com"], raw: RAW },
        signal(),
      ),
    ).rejects.toMatchObject({ problem: "certificate" })
    expect(plain.fake.submissions).toHaveLength(0)
  })

  it("reports an abort as the abort", async () => {
    const { fake, access } = await world()
    const controller = new AbortController()
    const sending = submit(
      access,
      { from: "bot@proton.me", recipients: ["a@example.com"], raw: RAW },
      controller.signal,
    )
    controller.abort(new Error("the run was stopped"))
    await expect(sending).rejects.toThrow("the run was stopped")
    expect(fake.submissions).toHaveLength(0)
  })

  it("refuses a submission with no recipient", async () => {
    const { access } = await world()
    await expect(
      submit(access, { from: "bot@proton.me", recipients: [], raw: RAW }, signal()),
    ).rejects.toThrow("no recipient")
  })
})
