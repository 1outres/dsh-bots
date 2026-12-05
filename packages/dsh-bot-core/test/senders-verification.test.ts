import { describe, expect, it } from "vitest"
import { SENDERS_EN, SENDERS_JA } from "../src/client/i18n-senders"
import { recipientLabel, unverifiedLine } from "../src/client/settings/SenderPolicyPage"
import type { BotConnector } from "../src/connector-contract"
import { connectorProblem } from "../src/host/connectors/catalog"
import { descriptorOf } from "../src/host/connectors/panel"
import { translateWith } from "./support/client"

const VERIFICATION = {
  en: "Mail whose sender Acme could not verify",
  ja: "Acme が送信元を確認できなかったメール",
}

const mailer = (senders: unknown): BotConnector<unknown, unknown> =>
  ({
    id: "acme",
    name: "Acme",
    subjects: ["bot"],
    sessions: "main",
    connections: { kind: "managed", provider: "acme" },
    tools: [],
    senders,
  }) as BotConnector<unknown, unknown>

describe("how a connector says it verifies senders", () => {
  it("is required with the senders of a connector", () => {
    expect(connectorProblem(mailer({ kind: "email", recipients: async () => ({}) }))).toBe(
      'connector "acme" has senders without a verification text',
    )
    expect(
      connectorProblem(
        mailer({ kind: "email", recipients: async () => ({}), verification: { ja: "x" } }),
      ),
    ).toBe('connector "acme" has senders without a verification text')
    expect(
      connectorProblem(
        mailer({ kind: "email", recipients: async () => ({}), verification: VERIFICATION }),
      ),
    ).toBe('connector "acme" has no tools')
  })

  it("reaches the client with the senders of the connector", () => {
    const connector = mailer({
      kind: "email",
      recipients: async () => ({}),
      verification: VERIFICATION,
    })
    expect(descriptorOf(connector, "bot").senders).toEqual({
      kind: "email",
      verification: VERIFICATION,
    })
  })

  it("is said on the sender policy page in the words of the connector, not of Gmail", () => {
    const english = unverifiedLine(translateWith(SENDERS_EN), (value) => value.en, {
      kind: "email",
      verification: VERIFICATION,
    })
    expect(english).toBe(
      "Mail whose sender Acme could not verify never counts as allowed by a rule; deny rules hide it anyway.",
    )
    const japanese = unverifiedLine(translateWith(SENDERS_JA), (value) => value.ja ?? value.en, {
      kind: "email",
      verification: VERIFICATION,
    })
    expect(japanese).toBe(
      "Acme が送信元を確認できなかったメールは、許可のルールがあっても許可されません。拒否のルールはそのまま効きます。",
    )
    expect(`${english}${japanese}`).not.toContain("Gmail")
  })
})
describe("a recipient of sent mail on the sender policy page", () => {
  it("shows the name with the address, and the address once when the name repeats it", () => {
    expect(recipientLabel({ address: "bob@example.com", name: "Bob", messages: 1 })).toBe(
      "Bob <bob@example.com>",
    )
    expect(recipientLabel({ address: "me@loutres.me", name: "me@loutres.me", messages: 1 })).toBe(
      "me@loutres.me",
    )
    expect(recipientLabel({ address: "me@loutres.me", name: " ME@Loutres.me ", messages: 1 })).toBe(
      "me@loutres.me",
    )
    expect(recipientLabel({ address: "ann@example.com", messages: 2 })).toBe("ann@example.com")
  })
})
