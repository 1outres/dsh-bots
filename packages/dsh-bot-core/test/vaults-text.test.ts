import { describe, expect, it } from "vitest"
import { en } from "../src/client/i18n"
import { removeAccountDescription } from "../src/client/vaults/text"
import { translateWith } from "./support/client"

const t = translateWith(en)

describe("the text that confirms removing a password manager account", () => {
  it("counts the logins that go with the account", () => {
    expect(removeAccountDescription(t, 3)).toBe("Its 3 logins given to bots go with it.")
    expect(removeAccountDescription(t, 1)).toBe("Its 1 login given to a bot goes with it.")
  })

  it("says that no bot uses the account when it has no login", () => {
    expect(removeAccountDescription(t, 0)).toBe("No bot uses a login from it.")
  })
})
