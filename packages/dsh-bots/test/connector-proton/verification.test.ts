import { describe, expect, it } from "vitest"
import { protonConnector } from "../../src/connector-proton/host/proton/connector"

describe("how Proton Mail verifies senders", () => {
  it("is said in Proton's words", () => {
    expect(protonConnector({ now: () => 0, newId: () => "x" }).senders?.verification).toEqual({
      en: "Mail whose sender Proton could not verify (DMARC for mail from outside Proton, Proton's own mark for mail inside it)",
      ja: "Proton が送信元を確認できなかったメール（Proton の外からのメールは DMARC、Proton の中のメールは Proton の印で確かめます）",
    })
  })
})
