import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, describe, expect, it } from "vitest"
import { ActionCard } from "../src/client/approvals/ActionCard"
import type { DecisionOutcome } from "../src/client/approvals/actions-model"
import { en, ja } from "../src/client/i18n"
import { FORMAT_LOCALE_KEY, localeFormat } from "../src/client/locale-format"
import { InquiryCard } from "../src/client/senders/InquiryCard"
import type { AnswerOutcome } from "../src/client/senders/inquiries"
import { grantUseText } from "../src/client/vaults/text"
import type { ConnectorActionView } from "../src/shared/connectors"
import { SENDER_INQUIRY_TTL_MS, type SenderInquiryView } from "../src/shared/senders"
import { translateWith } from "./support/client"

const AT = Date.UTC(2026, 10, 23, 12, 28, 18)
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const spaced = (text: string) => text.replace(/\s/g, " ")

const zone = process.env.TZ
process.env.TZ = "Asia/Tokyo"

afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const english = localeFormat(translateWith(en))
const japanese = localeFormat(translateWith(ja))

describe("localeFormat", () => {
  it("takes its language from the dictionary the messages come from", () => {
    expect(english.locale).toBe("en")
    expect(japanese.locale).toBe("ja")
  })

  it("writes instants in the messages' language and the reader's time zone", () => {
    expect(spaced(english.instant(AT, "dateTime"))).toBe("Nov 23, 2026, 9:28 PM")
    expect(japanese.instant(AT, "dateTime")).toBe("2026/11/23 21:28")
    expect(spaced(english.instant(AT, "time"))).toBe("9:28:18 PM")
    expect(japanese.instant(AT, "time")).toBe("21:28:18")
  })

  it("rounds an elapsed time down, and says just now under a minute", () => {
    const ago = (ms: number) => english.relative(AT - ms, AT, "elapsed")
    expect(ago(6 * SECOND)).toBe("just now")
    expect(ago(59 * SECOND)).toBe("just now")
    expect(ago(61 * SECOND)).toBe("1 minute ago")
    expect(ago(119 * SECOND)).toBe("1 minute ago")
    expect(ago(90 * MINUTE)).toBe("1 hour ago")
    expect(ago(47 * HOUR + 59 * MINUTE)).toBe("47 hours ago")
    expect(ago(72 * HOUR + 1)).toBe("3 days ago")
    expect(japanese.relative(AT - 6 * SECOND, AT, "elapsed")).toBe("たった今")
    expect(japanese.relative(AT - 61 * SECOND, AT, "elapsed")).toBe("1 分前")
  })

  it("says just now for a time ahead of the browser's clock, never a time to come", () => {
    expect(english.relative(AT + 5 * SECOND, AT, "elapsed")).toBe("just now")
    expect(english.relative(AT + 2 * HOUR, AT, "elapsed")).toBe("just now")
    expect(japanese.relative(AT + 5 * SECOND, AT, "elapsed")).toBe("たった今")
  })

  it("never shows more time than is left before a deadline", () => {
    const left = (ms: number) => english.relative(AT + ms, AT, "remaining")
    expect(left(7 * DAY)).toBe("in 7 days")
    expect(left(7 * DAY - SECOND)).toBe("in 6 days")
    expect(left(7 * DAY - 2 * MINUTE)).toBe("in 6 days")
    expect(left(6 * DAY + 23 * HOUR)).toBe("in 6 days")
    expect(left(48 * HOUR - 1)).toBe("in 47 hours")
    expect(left(5 * HOUR)).toBe("in 5 hours")
    expect(left(60 * MINUTE - 1)).toBe("in 59 minutes")
    expect(left(MINUTE)).toBe("in 1 minute")
    expect(japanese.relative(AT + 7 * DAY - 2 * MINUTE, AT, "remaining")).toBe("6 日後")
  })

  it("says less than a minute when under a minute is left", () => {
    expect(english.relative(AT + 30 * SECOND, AT, "remaining")).toBe("in less than a minute")
    expect(english.relative(AT + 1, AT, "remaining")).toBe("in less than a minute")
    expect(japanese.relative(AT + 30 * SECOND, AT, "remaining")).toBe("1 分以内")
  })

  it("counts seconds up, for the composer's countdown", () => {
    expect(english.relative(150_500, 0, "seconds")).toBe("in 151 seconds")
    expect(english.relative(1000, 0, "seconds")).toBe("in 1 second")
    expect(japanese.relative(30_000, 0, "seconds")).toBe("30 秒後")
  })

  it("words counts by the plural rules of the messages' language", () => {
    expect(english.count("connections.count", 1)).toBe("1 account")
    expect(english.count("connections.count", 2)).toBe("2 accounts")
    expect(english.count("files.search.count", 0)).toBe("0 files")
    expect(english.count("files.search.count", 1200)).toBe("1,200 files")
    expect(english.count("bot.waiting", 1)).toBe("1 connector action waits for your decision")
    expect(english.count("bot.unread", 1)).toBe("1 new message in Main")
    expect(english.count("bot.unread", 3)).toBe("3 new messages in Main")
    expect(japanese.count("bot.unread", 1)).toBe("Main に新着 1 件")
    expect(english.count("sessions.expand", 1)).toBe("Show 1 more session")
    expect(english.count("archive.confirm.jobs", 1, { names: "build" })).toBe(
      "1 background job: build",
    )
    expect(japanese.count("connections.count", 1)).toBe("1 個のアカウント")
    expect(japanese.count("sessions.expand", 3)).toBe("さらに3件のセッションを表示")
  })
})

describe("dictionaries", () => {
  const dictionaries = { en, ja }

  it("names the unread line in both languages", () => {
    expect(translateWith(en)("mainView.unread")).toBe("New messages")
    expect(translateWith(ja)("mainView.unread")).toBe("新しいメッセージ")
  })
  const pluralKeys = Object.keys(en)
    .filter((key) => key.endsWith(".other"))
    .map((key) => key.slice(0, -".other".length))
    .filter((base) => `${base}.one` in en)

  it.each(Object.entries(dictionaries))(
    "%s words every plural message for each category its language uses",
    (_, dictionary) => {
      const categories = new Intl.PluralRules(dictionary[FORMAT_LOCALE_KEY]).resolvedOptions()
        .pluralCategories
      const missing = pluralKeys.flatMap((key) =>
        categories
          .filter((category) => dictionary[`${key}.${category}`] === undefined)
          .map((category) => `${key}.${category}`),
      )
      expect(missing).toEqual([])
    },
  )

  it.each(Object.entries(dictionaries))(
    "%s puts {count} in every plural message and no plural message without it",
    (_, dictionary) => {
      const words = Object.entries(dictionary).filter(([key]) =>
        pluralKeys.some((base) => key.startsWith(`${base}.`)),
      )
      expect(words.filter(([, text]) => !text.includes("{count}"))).toEqual([])
    },
  )
})

describe("approval card times", () => {
  const action: ConnectorActionView = {
    id: "a",
    botId: "b1",
    connector: { id: "mail", name: "Mail" },
    tool: "send",
    toolName: "mail_send",
    args: {},
    preview: { title: "Send this email?", fields: [] },
    createdAt: AT - 6 * SECOND,
    expiresAt: AT - 6 * SECOND + 7 * DAY,
    status: { state: "pending" },
  }
  const render = (
    dictionary: Readonly<Record<string, string>>,
    shown: ConnectorActionView = action,
    now = AT,
  ) =>
    spaced(
      renderToStaticMarkup(
        createElement(ActionCard, {
          t: translateWith(dictionary),
          action: shown,
          now,
          decide: async (): Promise<DecisionOutcome> => ({
            kind: "unreachable",
            failure: "connection",
          }),
        }),
      ),
    )

  it("labels the expiry and rounds the time left down, with the instant as its tooltip", () => {
    expect(render(en)).toContain(
      'title="Nov 30, 2026, 9:28 PM" data-dshb-action-expiry="">Expires in 6 days<',
    )
    expect(render(ja)).toContain('title="2026/11/30 21:28" data-dshb-action-expiry="">期限 6 日後<')
  })

  it("labels the request time, and says just now for a card that has just come", () => {
    expect(render(en)).toContain(
      'title="Nov 23, 2026, 9:28 PM">Mail · mail_send · Requested just now<',
    )
    expect(render(ja)).toContain('title="2026/11/23 21:28">Mail · mail_send · 依頼 たった今<')
  })

  it("says just now for a request stamped ahead of the browser's clock", () => {
    expect(render(en, action, AT - 10 * SECOND)).toContain("Mail · mail_send · Requested just now<")
  })

  it("says less than a minute when the deadline is under a minute away", () => {
    const closing = { ...action, expiresAt: AT + 30 * SECOND }
    expect(render(en, closing)).toContain(">Expires in less than a minute<")
    expect(render(ja, closing)).toContain(">期限 1 分以内<")
  })
})

describe("sender inquiry card times", () => {
  const inquiry: SenderInquiryView = {
    id: "i1",
    connectionId: "c1",
    account: "ann@example.com",
    connector: { id: "mail", name: "Mail" },
    address: "bob@example.org",
    domain: "example.org",
    choices: ["allow-address", "deny-address"],
    waiting: 1,
    samples: [],
    createdAt: AT - 6 * SECOND,
    updatedAt: AT - 6 * SECOND,
    expiresAt: AT - 6 * SECOND + SENDER_INQUIRY_TTL_MS,
    status: { state: "pending" },
  }
  const render = (dictionary: Readonly<Record<string, string>>) =>
    spaced(
      renderToStaticMarkup(
        createElement(InquiryCard, {
          t: translateWith(dictionary),
          inquiry,
          now: AT,
          answer: async (): Promise<AnswerOutcome> => ({ kind: "unreachable", message: "x" }),
        }),
      ),
    )

  it("rounds the time left down and says just now for a new inquiry", () => {
    const html = render(en)
    expect(html).toContain('data-dshb-sender-inquiry-expiry="">expires in 29 days<')
    expect(html).toContain(">Mail · ann@example.com · just now<")
    expect(render(ja)).toContain(">Mail · ann@example.com · たった今<")
  })
})

describe("login use times", () => {
  it("says when a login was last used, rounding down", () => {
    const english = translateWith(en)
    expect(grantUseText(english, { lastUsedAt: AT - 6 * SECOND }, AT)).toBe("Used just now")
    expect(grantUseText(english, { lastUsedAt: AT - 119 * SECOND }, AT)).toBe("Used 1 minute ago")
    expect(grantUseText(english, {}, AT)).toBe(en["logins.neverUsed"])
    expect(grantUseText(translateWith(ja), { lastUsedAt: AT - 6 * SECOND }, AT)).toBe(
      "最終使用 たった今",
    )
  })
})
