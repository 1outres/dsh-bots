import {
  createFakeMail,
  type FakeMail,
  type FakeUser,
  TEST_CERTIFICATE,
} from "../../../../../dev/fake-mail/index.js"
import type { MailboxAccess, MailTls } from "../../../src/mail/access/mailbox"

export const BOT: FakeUser = {
  username: "bot@proton.me",
  password: "bridge-password-22-bytes",
  addresses: ["bot@proton.me", "bot.alias@pm.me"],
}

export async function startFakeMail(
  options: Parameters<typeof createFakeMail>[0] = {},
): Promise<{ fake: FakeMail; access: MailboxAccess }> {
  const fake = createFakeMail({ users: [BOT], mode: "proton", ...options })
  const ports = await fake.listen()
  const tls: MailTls = options.tls === "implicit" ? "implicit" : "starttls"
  const server = (port: number) => ({ host: "127.0.0.1", port, tls, certificate: TEST_CERTIFICATE })
  return {
    fake,
    access: {
      imap: server(ports.imap),
      smtp: server(ports.smtp),
      username: BOT.username,
      password: BOT.password,
    },
  }
}

export function mail(lines: readonly string[]): string {
  return [...lines, ""].join("\r\n")
}
