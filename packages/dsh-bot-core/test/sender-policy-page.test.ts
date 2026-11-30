import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SENDERS_EN, SENDERS_JA } from "../src/client/i18n-senders"
import { FORMAT_LOCALE_KEY } from "../src/client/locale-format"
import type { SendersFeed, SendersState } from "../src/client/senders/model"
import { SenderAccounts } from "../src/client/settings/SenderAccounts"
import { SenderPolicyPage } from "../src/client/settings/SenderPolicyPage"
import type { Translate } from "../src/client/types"
import type { SenderPolicyView, SenderUnknown } from "../src/shared/senders"
import { translateWith } from "./support/client"
import { idleSenders, probeDescriptor, probeView } from "./support/connectors-client"

const english = translateWith({ ...SENDERS_EN, [FORMAT_LOCALE_KEY]: "en" })
const japanese = translateWith({ ...SENDERS_JA, [FORMAT_LOCALE_KEY]: "ja" })

const view = probeView({
  descriptor: {
    ...probeDescriptor,
    senders: { kind: "email", verification: { en: "Mail whose sender Acme could not verify" } },
  },
})

const feedOf = (state: SendersState): SendersFeed => ({
  ...idleSenders(),
  getSnapshot: () => state,
})

const account = (connectionId: string, unknown: SenderUnknown | undefined): SenderPolicyView => ({
  connectionId,
  account: `${connectionId}@example.com`,
  ...(unknown === undefined ? {} : { policy: { unknown, rules: [] } }),
  inquiries: [],
})

function page(t: Translate, unknown: SenderUnknown | undefined) {
  return renderToStaticMarkup(
    createElement(SenderPolicyPage, {
      t,
      text: (value) => value.en,
      view,
      connectionId: "me",
      senders: feedOf({
        status: "ready",
        snapshot: { accounts: [account("me", unknown), account("other", "allow")] },
      }),
      confirm: async () => false,
    }),
  )
}

const labelsOf = (markup: string) =>
  [...markup.matchAll(/<span class="dshb-ui-row-label">(.*?)<\/span>/g)].map(([, text]) => text)

const notesOf = (markup: string) =>
  [...markup.matchAll(/<p class="dshb-ui-note-text"([^>]*)>(.*?)<\/p>/g)].map(
    ([, attributes, text]) => ({ attributes, text }),
  )

describe("the sender policy page", () => {
  it("never says a sentence as a row label", () => {
    for (const t of [english, japanese]) {
      for (const unknown of ["allow", "ask", "deny", undefined] as const) {
        for (const label of labelsOf(page(t, unknown))) {
          expect(label).not.toMatch(/[.。]$/)
        }
      }
    }
  })

  it("says under the choice that Ask and Hide hide older mail too, as a warning", () => {
    expect(page(english, "ask")).toContain(
      `<span class="dshb-ui-row-detail" data-tone="warning">${SENDERS_EN["senders.unknown.past"]}</span>`,
    )
    expect(page(english, "deny")).toContain(SENDERS_EN["senders.unknown.past"])
    expect(page(english, "allow")).not.toContain(SENDERS_EN["senders.unknown.past"])
  })

  it("says how the connector verifies senders in a note", () => {
    expect(notesOf(page(english, "ask"))).toContainEqual({
      attributes: "",
      text: "Mail whose sender Acme could not verify never counts as allowed by a rule; deny rules hide it anyway.",
    })
  })

  it("says that the account has no sender policy yet as an alert", () => {
    expect(notesOf(page(english, undefined))).toContainEqual({
      attributes: ' data-tone="danger" role="alert"',
      text: SENDERS_EN["senders.unknown.missing"],
    })
    expect(page(english, "ask")).not.toContain(SENDERS_EN["senders.unknown.missing"])
  })

  it("drops the explanations no spec asks for", () => {
    const markup = page(english, "ask")
    for (const gone of [
      "The policy belongs to the account",
      "Reads the recipients of",
      "Replaces the other account's policy",
    ]) {
      expect(markup).not.toContain(gone)
    }
    for (const unknown of ["allow", "ask", "deny"] as const) {
      expect(markup).not.toContain(`>${SENDERS_EN[`senders.unknown.${unknown}.description`]}<`)
    }
    for (const key of [
      "senders.page.shared",
      "senders.recipients.description",
      "senders.copy.description",
      "senders.group.description",
    ]) {
      expect(Object.keys(SENDERS_EN)).not.toContain(key)
      expect(Object.keys(SENDERS_JA)).not.toContain(key)
    }
  })

  it("names the sent mail the recipients are read from with a short label", () => {
    expect(labelsOf(page(english, "ask"))).toContain("Latest 200 sent messages")
    expect(labelsOf(page(japanese, "ask"))).toContain("最近送った 200 件のメール")
  })
})

describe("the senders group of a connector", () => {
  it("says that the policies cannot be shown as an alert, with no label", () => {
    const markup = renderToStaticMarkup(
      createElement(SenderAccounts, {
        t: english,
        view: {
          ...view,
          accounts: [
            { connectionId: "me", label: "Me", method: "oauth", status: "active", granted: true },
          ],
        },
        senders: feedOf({ status: "failed", message: "boom" }),
        open() {},
      }),
    )
    expect(notesOf(markup)).toEqual([
      {
        attributes: ' data-tone="danger" role="alert"',
        text: "The sender policy cannot be shown: boom",
      },
    ])
    expect(labelsOf(markup)).toEqual(["Me"])
  })
})
