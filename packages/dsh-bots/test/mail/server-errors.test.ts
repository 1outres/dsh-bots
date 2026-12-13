import type { BotConnectorConnection } from "@loutres/dsh-bot-core"
import { afterEach, describe, expect, it } from "vitest"
import type { MailAccount, MailServerError } from "../../src/mail/access/mailbox"
import { mailSetup, run, signIn } from "./support/connector"
import { startFakeMail } from "./support/fake-mail"

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

const describeServerError = (error: MailServerError) => `the test service failed (${error.problem})`

async function world(tls: "starttls" | "none") {
  const started = await startFakeMail({ tls })
  closers.push(() => started.fake.close())
  const access = {
    ...started.access,
    imap: { ...started.access.imap, tls: "starttls" as const },
    smtp: { ...started.access.smtp, tls: "starttls" as const },
  }
  const setup = mailSetup(access, undefined, undefined, describeServerError)
  const record = await signIn(setup)
  const connection: BotConnectorConnection<MailAccount> = {
    info: { ...record, account: record.account } as never,
    access: setup.account,
  }
  return { setup, connection }
}

describe("server errors", () => {
  it("are told in the words the service gives, for tools, events and sent recipients", async () => {
    const { setup, connection } = await world("none")
    await expect(run(setup, "list_folders")).rejects.toThrow("the test service failed (tls)")
    await expect(
      setup.connector.events?.poll({ connection, signal: new AbortController().signal }, undefined),
    ).rejects.toThrow("the test service failed (tls)")
    await expect(
      setup.connector.senders?.recipients({
        connection,
        limit: 10,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("the test service failed (tls)")
  })

  it("leave other errors as they are", async () => {
    const { setup } = await world("starttls")
    await expect(run(setup, "get_message", { message_id: "INBOX:x:1" })).rejects.toThrow()
    await expect(run(setup, "get_message", { message_id: "INBOX:x:1" })).rejects.not.toThrow(
      "the test service failed",
    )
  })
})
