import type { ConnectionProviderView, ConnectionView } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { welcomeAccountsOf } from "../src/host/onboarding/accounts"

const provider = { id: "google" } as ConnectionProviderView

const connection = (status: ConnectionView["status"]) =>
  ({ id: `c-${status}`, provider: "google", status }) as ConnectionView

describe("the accounts step of the welcome guide", () => {
  it("is offered when the platform has a sign-in provider", () => {
    expect(welcomeAccountsOf({ providers: () => [], connections: () => [] })).toEqual({
      offered: false,
      connected: false,
    })
    expect(welcomeAccountsOf({ providers: () => [provider], connections: () => [] })).toEqual({
      offered: true,
      connected: false,
    })
  })

  it("is done once one account works", () => {
    expect(
      welcomeAccountsOf({
        providers: () => [provider],
        connections: () => [connection("needs-reauth")],
      }).connected,
    ).toBe(false)
    expect(
      welcomeAccountsOf({
        providers: () => [provider],
        connections: () => [connection("needs-reauth"), connection("active")],
      }).connected,
    ).toBe(true)
  })
})
