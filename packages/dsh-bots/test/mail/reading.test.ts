import { describe, expect, it } from "vitest"
import { headline, htmlText } from "../../src/mail/model/reading"

describe("reading helpers", () => {
  it("turn HTML into text", () => {
    expect(
      htmlText("<style>p{}</style><p>Hi&nbsp;<b>Ann</b></p><div>a &lt;b&gt; &amp; c</div><br/>x"),
    ).toBe("Hi Ann\na <b> & c\n\nx")
  })

  it("write a one-line headline", () => {
    expect(headline({ from: "Ann <a@example.com>", subject: "Hi", date: "today" })).toBe(
      "From: Ann <a@example.com> · Subject: Hi · Date: today",
    )
    expect(headline({})).toBe("From: (unknown) · Subject: (no subject)")
  })
})
