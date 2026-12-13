import { describe, expect, it } from "vitest"
import { countRecipients } from "../../src/mail/model/recipients"

describe("recipients of sent mail", () => {
  it("count each address once per message, keep the first name and leave out the account", () => {
    expect(
      countRecipients(
        [
          { to: "Bob <Bob@example.com>, ann@example.com", cc: "bob@example.com" },
          { to: "carol@example.org", bcc: "Robert <bob@example.com>" },
          { to: "Ann Alias <ann@alias.example>" },
        ],
        ["ann@example.com", "ANN@alias.example"],
      ),
    ).toEqual([
      { address: "bob@example.com", name: "Bob", messages: 2 },
      { address: "carol@example.org", messages: 1 },
    ])
  })

  it("keep no name that only repeats the address", () => {
    expect(
      countRecipients(
        [{ to: '"me@loutres.me" <me@loutres.me>, "Dan@Example.com " <dan@example.com>' }],
        [],
      ),
    ).toEqual([
      { address: "me@loutres.me", messages: 1 },
      { address: "dan@example.com", messages: 1 },
    ])
  })
})
