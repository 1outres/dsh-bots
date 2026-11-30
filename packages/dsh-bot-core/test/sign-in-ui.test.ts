import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SIGN_IN_UI, signInOwner } from "../src/client/accounts/sign-in-ui"
import { BlockRow, Button, LinkRow, Row, TextInput } from "../src/client/ui"
import type { ConnectionProviderView } from "../src/shared/connections"

const provider: ConnectionProviderView = {
  id: "proton",
  name: "Proton Mail",
  services: [],
  method: { kind: "managed", readiness: { state: "ready" } },
  development: false,
}

describe("the UI a sign-in screen gets", () => {
  it("is bot-core's own rows, buttons and input", () => {
    expect(SIGN_IN_UI).toEqual({ Row, BlockRow, LinkRow, Button, Input: TextInput })
  })

  it("comes with the provider, the attempt and the actions", () => {
    const actions = {
      detail: undefined,
      begin: async () => {},
      submit: async () => {},
      cancel: async () => {},
    }
    expect(signInOwner(provider, actions)).toEqual({
      provider,
      attempt: undefined,
      begin: actions.begin,
      submit: actions.submit,
      cancel: actions.cancel,
      ui: SIGN_IN_UI,
    })
  })

  it("has an input that names its type and what the browser may fill in", () => {
    const html = renderToStaticMarkup(
      createElement(SIGN_IN_UI.Input, {
        value: "",
        onChange: () => {},
        label: "Email",
        type: "email",
        autoComplete: "username",
        name: "username",
      }),
    )
    expect(html).toContain('type="email"')
    expect(html).toContain('autoComplete="username"')
    expect(html).toContain('name="username"')
    const code = renderToStaticMarkup(
      createElement(SIGN_IN_UI.Input, {
        value: "",
        onChange: () => {},
        label: "Code",
        type: "text",
        autoComplete: "one-time-code",
        inputMode: "numeric",
      }),
    )
    expect(code).toContain('inputMode="numeric"')
  })
})
