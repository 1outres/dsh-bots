import { describe, expect, it } from "vitest"
import { toggledService } from "../src/client/accounts/add-account"
import {
  initialSelection,
  signInAgainBlocked,
  signInAgainOf,
  signInAgainRequestOf,
} from "../src/client/accounts/sign-in-again"
import type { ConnectionProviderView, ConnectionView } from "../src/shared/connections"

const google: ConnectionProviderView = {
  id: "google",
  name: "Google",
  services: [
    { connectorId: "gmail", name: "Gmail", scopes: [] },
    { connectorId: "gcal", name: "Google Calendar", scopes: [] },
    { connectorId: "gdrive", name: "Google Drive", scopes: [] },
  ],
  method: {
    kind: "oauth",
    client: { kind: "configured", clientId: "id", secretSet: true, configured: true },
    callbackPath: "/cb",
  },
  development: false,
}

const account = (services: readonly string[]): ConnectionView => ({
  id: "conn-1",
  provider: "google",
  services,
  label: "Alice",
  method: "oauth",
  account: { subject: "1", email: "alice@example.com" },
  grantedScopes: [],
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: [],
})

describe("toggling a service", () => {
  it("adds a service once and removes it, keeping the order of the others", () => {
    expect(toggledService(["gmail"], "gcal", true)).toEqual(["gmail", "gcal"])
    expect(toggledService(["gmail", "gcal"], "gcal", true)).toEqual(["gmail", "gcal"])
    expect(toggledService(["gmail", "gcal"], "gmail", false)).toEqual(["gcal"])
  })
})

describe("signing in again", () => {
  it("starts at once when the account already has every service of the provider", () => {
    expect(signInAgainOf(google, account(["gmail", "gcal", "gdrive"]))).toEqual({
      kind: "start",
      request: { services: ["gmail", "gcal", "gdrive"], connectionId: "conn-1" },
    })
  })

  it("asks first when the provider has services the account does not have", () => {
    expect(signInAgainOf(google, account(["gmail", "gcal"]))).toEqual({
      kind: "choose",
      choices: [
        { connectorId: "gmail", name: "Gmail", held: true },
        { connectorId: "gcal", name: "Google Calendar", held: true },
        { connectorId: "gdrive", name: "Google Drive", held: false },
      ],
    })
  })

  it("lists every service as new for an account that has none", () => {
    const plan = signInAgainOf(google, account([]))
    expect(plan.kind).toBe("choose")
    if (plan.kind === "choose") expect(plan.choices.every((choice) => !choice.held)).toBe(true)
  })

  it("ignores services the provider no longer offers", () => {
    expect(signInAgainOf(google, account(["gmail", "gcal", "gdrive", "old"]))).toEqual({
      kind: "start",
      request: { services: ["gmail", "gcal", "gdrive"], connectionId: "conn-1" },
    })
  })

  const choices = [
    { connectorId: "gmail", name: "Gmail", held: true },
    { connectorId: "gdrive", name: "Google Drive", held: false },
  ]

  it("selects every service at first", () => {
    expect(initialSelection(choices)).toEqual(["gmail", "gdrive"])
  })

  it("builds the request from the selected services of the provider, in its order", () => {
    expect(signInAgainRequestOf(choices, ["gdrive", "gmail"], "conn-1")).toEqual({
      services: ["gmail", "gdrive"],
      connectionId: "conn-1",
    })
    expect(signInAgainRequestOf(choices, ["gmail"], "conn-1")).toEqual({
      services: ["gmail"],
      connectionId: "conn-1",
    })
  })

  it("always keeps a service the account has, even if the selection lacks it", () => {
    expect(signInAgainRequestOf(choices, [], "conn-1")).toEqual({
      services: ["gmail"],
      connectionId: "conn-1",
    })
  })

  it("blocks the start only when nothing would be requested", () => {
    expect(signInAgainBlocked(choices, ["gdrive"])).toBe(false)
    expect(
      signInAgainBlocked([{ connectorId: "gdrive", name: "Google Drive", held: false }], []),
    ).toBe(true)
  })
})
