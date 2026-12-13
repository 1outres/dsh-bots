import { describe, expect, it } from "vitest"
import { parseMessage } from "../../src/mail/mime/parse"
import { PROTON_AUTHSERV_ID, protonSender } from "../../src/mail/senders/proton"

const OWN = ["bot@proton.me", "Bot.Alias@pm.me"]

async function judge(lines: readonly string[]) {
  const parsed = await parseMessage(new TextEncoder().encode([...lines, "", "body"].join("\r\n")))
  return protonSender(parsed.message, OWN)
}

const EXTERNAL = [
  "X-Pm-Gluon-Id: 1f0e",
  "Return-Path: <bounce@example.com>",
  "Authentication-Results: mx.google.com; dmarc=pass header.from=example.com",
  "ARC-Seal: i=1; a=rsa-sha256; d=google.com; s=arc; cv=none",
  "DKIM-Signature: v=1; a=rsa-sha256; d=example.com; s=s1; b=abc",
  "Authentication-Results: mail.protonmail.ch; dmarc=pass (p=quarantine dis=none)",
  " header.from=example.com",
  "Authentication-Results: mail.protonmail.ch; spf=pass smtp.mailfrom=example.com",
  "Authentication-Results: mail.protonmail.ch; arc=none smtp.remote-ip=192.0.2.1",
  "Authentication-Results: mail.protonmail.ch; dkim=pass (Good 2048 bit rsa-sha256",
  " signature) header.d=example.com header.a=rsa-sha256",
  "Authentication-Results: mail.protonmail.ch; dkim=pass (2048-bit key)",
  " header.d=example.com header.i=@example.com header.b=abc",
  "Received: from mail.example.com by mailin012.protonmail.ch",
  "X-Pm-Origin: external",
  "X-Pm-Content-Encryption: on-delivery",
  "X-Pm-Spamscore: 0",
  "From: Ann <ann@example.com>",
  "To: bot@proton.me",
  "Subject: Hello",
]

const INTERNAL = [
  "X-Pm-Gluon-Id: 2a1b",
  "Received: from mail.protonmail.ch by mail.protonmail.ch",
  "X-Pm-Origin: internal",
  "X-Pm-Content-Encryption: end-to-end",
  "From: Carol <carol@proton.me>",
  "To: bot@proton.me",
  "Subject: Hi from Proton",
]

describe("Proton's sender rules", () => {
  it("verifies external mail by Proton's single DMARC pass for the From domain", async () => {
    expect(PROTON_AUTHSERV_ID).toBe("mail.protonmail.ch")
    expect(await judge(EXTERNAL)).toEqual({
      kind: "external",
      address: "ann@example.com",
      verified: true,
    })
  })

  it("verifies internal mail only without any Authentication-Results and from a Proton domain", async () => {
    expect(await judge(INTERNAL)).toEqual({
      kind: "external",
      address: "carol@proton.me",
      verified: true,
    })
    for (const domain of ["protonmail.com", "protonmail.ch", "pm.me"]) {
      const from = INTERNAL.map((line) => (line.startsWith("From:") ? `From: c@${domain}` : line))
      expect(await judge(from)).toMatchObject({ verified: true })
    }
    const gmail = INTERNAL.map((line) => (line.startsWith("From:") ? "From: c@gmail.com" : line))
    expect(await judge(gmail)).toMatchObject({ verified: false })
    expect(
      await judge([
        ...INTERNAL,
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=proton.me",
      ]),
    ).toMatchObject({ verified: false })
  })

  it("verifies Proton's own internal notifications from a subdomain of a Proton domain", async () => {
    const from = (address: string) =>
      INTERNAL.map((line) => (line.startsWith("From:") ? `From: Proton <${address}>` : line))
    expect(await judge(from("no-reply@notify.proton.me"))).toEqual({
      kind: "external",
      address: "no-reply@notify.proton.me",
      verified: true,
    })
    for (const address of ["a@x.protonmail.com", "a@b.c.protonmail.ch", "a@news.pm.me"]) {
      expect(await judge(from(address))).toMatchObject({ verified: true })
    }
    for (const address of ["a@notproton.me", "a@proton.me.example.com", "a@fakepm.me"]) {
      expect(await judge(from(address))).toMatchObject({ verified: false })
    }
    expect(
      await judge([
        ...from("no-reply@notify.proton.me"),
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=notify.proton.me",
      ]),
    ).toMatchObject({ verified: false })
    expect(
      await judge(
        from("no-reply@notify.proton.me").map((line) =>
          line.startsWith("X-Pm-Origin") ? "X-Pm-Origin: external" : line,
        ),
      ),
    ).toMatchObject({ verified: false })
  })

  it("does not verify a message with a forged extra X-Pm-Origin or none", async () => {
    expect(await judge([...EXTERNAL, "X-Pm-Origin: internal"])).toMatchObject({ verified: false })
    expect(await judge([...INTERNAL, "X-Pm-Origin: internal"])).toMatchObject({ verified: false })
    expect(await judge(EXTERNAL.filter((line) => !line.startsWith("X-Pm-Origin")))).toMatchObject({
      verified: false,
    })
    expect(
      await judge(
        EXTERNAL.map((line) => (line.startsWith("X-Pm-Origin") ? "X-Pm-Origin: import" : line)),
      ),
    ).toMatchObject({ verified: false })
  })

  it("ignores Authentication-Results of other authserv-ids", async () => {
    const others = [
      "X-Pm-Origin: external",
      "Authentication-Results: mailin012.protonmail.ch; dmarc=pass header.from=example.com",
      "Authentication-Results: mail17i.protonmail.ch; dmarc=pass header.from=example.com",
      "Authentication-Results: mx.google.com; dmarc=pass header.from=example.com",
      "Authentication-Results: mail.protonmail.ch.evil.example; dmarc=pass header.from=example.com",
      "From: ann@example.com",
    ]
    expect(await judge(others)).toMatchObject({ verified: false })
  })

  it("refuses more than one DMARC result, a failed one, or one for another domain", async () => {
    expect(
      await judge([
        ...EXTERNAL,
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=example.com",
      ]),
    ).toMatchObject({ verified: false })
    expect(
      await judge([
        ...EXTERNAL.slice(0, 5),
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=example.com; dmarc=pass header.from=example.com",
        ...EXTERNAL.slice(7),
      ]),
    ).toMatchObject({ verified: false })
    const replaced = (dmarc: string) => [
      ...EXTERNAL.slice(0, 5),
      `Authentication-Results: mail.protonmail.ch; ${dmarc}`,
      ...EXTERNAL.slice(7),
    ]
    expect(await judge(replaced("dmarc=pass header.from=example.com"))).toMatchObject({
      verified: true,
    })
    expect(await judge(replaced("dmarc=fail header.from=example.com"))).toMatchObject({
      verified: false,
    })
    expect(await judge(replaced("dmarc=pass header.from=evil.example"))).toMatchObject({
      verified: false,
    })
    expect(await judge(replaced("dmarc=pass header.from=mail.example.com"))).toMatchObject({
      verified: false,
    })
    expect(
      await judge(replaced("dmarc=pass header.from=example.com; dmarc (unreadable)")),
    ).toMatchObject({ verified: false })
    expect(await judge(replaced("dmarc=pass header.from=example.com; DMARC=2"))).toMatchObject({
      verified: false,
    })
  })

  it("compares an internationalized From domain in its ASCII form", async () => {
    expect(
      await judge([
        "X-Pm-Origin: external",
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=xn--r8jz45g.jp",
        "From: =?UTF-8?B?5aSq6YOO?= <taro@例え.jp>",
      ]),
    ).toEqual({ kind: "external", address: "taro@例え.jp", verified: true })
  })

  it("names the account itself only for its own internal mail", async () => {
    expect(await judge(["X-Pm-Origin: internal", "From: Bot <BOT@proton.me>"])).toEqual({
      kind: "self",
    })
    expect(await judge(["X-Pm-Origin: internal", "From: bot.alias@pm.me"])).toEqual({
      kind: "self",
    })
  })

  it("judges an outside spoof of the account's own address as an outside sender", async () => {
    const spoof = (lines: readonly string[]) => judge([...lines, "From: Bot <bot@proton.me>"])
    expect(await spoof([])).toEqual({ kind: "external", address: "bot@proton.me", verified: false })
    expect(
      await spoof([
        "X-Pm-Origin: external",
        "Authentication-Results: mail.protonmail.ch; dmarc=fail header.from=proton.me",
      ]),
    ).toEqual({ kind: "external", address: "bot@proton.me", verified: false })
    expect(await spoof(["X-Pm-Origin: internal", "X-Pm-Origin: internal"])).toMatchObject({
      kind: "external",
      verified: false,
    })
    expect(
      await spoof([
        "X-Pm-Origin: internal",
        "Authentication-Results: mx.google.com; dmarc=pass header.from=proton.me",
      ]),
    ).toMatchObject({ kind: "external", verified: false })
    expect(
      await spoof([
        "X-Pm-Origin: external",
        "Authentication-Results: mail.protonmail.ch; dmarc=pass header.from=proton.me",
      ]),
    ).toEqual({ kind: "external", address: "bot@proton.me", verified: true })
  })

  it("reads the address from the raw header, so an encoded word cannot hide it", async () => {
    expect(
      await judge(["X-Pm-Origin: internal", "From: =?UTF-8?B?Ym90QHByb3Rvbi5tZQ==?="]),
    ).toEqual({
      kind: "anonymous",
    })
    expect(
      await judge([
        "X-Pm-Origin: internal",
        "From: =?UTF-8?B?Ym90QHByb3Rvbi5tZQ==?= <x@evil.example>",
      ]),
    ).toEqual({ kind: "external", address: "x@evil.example", verified: false })
  })

  it("treats a missing, repeated or multiple From as anonymous", async () => {
    expect(await judge(["X-Pm-Origin: internal", "Subject: x"])).toEqual({ kind: "anonymous" })
    expect(await judge([...INTERNAL, "From: other@proton.me"])).toEqual({ kind: "anonymous" })
    expect(await judge(["From: a@proton.me, b@proton.me"])).toEqual({ kind: "anonymous" })
    expect(await judge(["From: not an address"])).toEqual({ kind: "anonymous" })
    expect(await judge(["From: a@proton.me, <garbage>"])).toEqual({ kind: "anonymous" })
    expect(await judge(["From: a@proton.me,"])).toEqual({ kind: "anonymous" })
    expect(await judge(["From: undisclosed-recipients:;"])).toEqual({ kind: "anonymous" })
    expect(await judge(["X-Pm-Origin: internal", 'From: "Doe, Jane" <jane@proton.me>'])).toEqual({
      kind: "external",
      address: "jane@proton.me",
      verified: true,
    })
  })
})
