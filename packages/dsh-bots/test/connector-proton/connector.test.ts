import { describe, expect, it } from "vitest"
import {
  describeBridgeError,
  PROTON_FOLDERS,
  protonConnector,
} from "../../src/connector-proton/host/proton/connector"
import { MailServerError } from "../../src/mail/entries/imap"

describe("the Proton Mail connector", () => {
  it("uses Proton's folders and lets Bridge save sent mail", () => {
    const connector = protonConnector({ now: () => 0, newId: () => "x" })
    expect(connector.connections).toEqual({ kind: "managed", provider: "proton" })
    expect(PROTON_FOLDERS).toMatchObject({
      sentCopy: "server-saves",
      stableIdHeader: "X-Pm-Internal-Id",
      selfReference: { kind: "stable-id", domain: "protonmail.internalid" },
    })
    expect(connector.tools.find((tool) => tool.name === "send_draft")?.permission).toBe("ask")
  })

  it("tells the mail server errors of Bridge in its own words", () => {
    expect(describeBridgeError(new MailServerError("tls", "no STARTTLS"))).toBe(
      "Proton Mail Bridge did not offer TLS on its mail port, so nothing was sent. Another program may use the port; restart dsh-bots.",
    )
    expect(describeBridgeError(new MailServerError("certificate", "x"))).toBe(
      "Proton Mail Bridge showed another certificate than the one it exported. Another program may use its mail port; restart dsh-bots.",
    )
    expect(describeBridgeError(new MailServerError("login", "refused"))).toBe(
      "Proton Mail Bridge refused the login of this account. Sign the account in again.",
    )
    expect(describeBridgeError(new MailServerError("connection", "ECONNREFUSED"))).toBe(
      "Proton Mail Bridge could not be reached on its mail port (ECONNREFUSED).",
    )
    expect(describeBridgeError(new MailServerError("server", "Trash exists already"))).toBe(
      "Proton Mail Bridge: Trash exists already",
    )
  })
})
