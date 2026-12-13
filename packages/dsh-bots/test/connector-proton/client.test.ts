import type {
  ConnectionAttemptDetail,
  ConnectionSignInProps,
  ConnectionSignInUi,
} from "@loutres/dsh-bot-core"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en, ja } from "../../src/connector-proton/client/i18n"
import { apply } from "../../src/connector-proton/client/index"
import { ProtonSignIn } from "../../src/connector-proton/client/ProtonSignIn"

const translate =
  (dictionary: Readonly<Record<string, string>>) =>
  (key: string, params: Record<string, unknown> = {}) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))

const ui: ConnectionSignInUi = {
  Row: (props) =>
    createElement(
      "div",
      { "data-row": "" },
      props.leading,
      createElement("span", { "data-label": "" }, props.label),
      props.meta === undefined
        ? null
        : createElement("span", { "data-meta": props.metaTone ?? "" }, props.meta),
      props.trailing,
    ),
  BlockRow: (props) => createElement("div", { "data-block": "" }, props.label, props.children),
  LinkRow: (props) =>
    createElement("a", { "data-link": "", href: props.href }, props.label, props.meta),
  Button: (props) =>
    createElement(
      "button",
      {
        "data-variant": props.variant,
        type: props.type ?? "button",
        form: props.form,
        disabled: props.disabled,
      },
      props.children,
    ),
  Input: (props) =>
    createElement("input", {
      "data-input": "",
      name: props.name,
      type: props.type,
      autoComplete: props.autoComplete,
      inputMode: props.inputMode,
      "aria-label": props.label,
      value: props.value,
      readOnly: true,
    }),
}

const owner = (attempt: ConnectionAttemptDetail | undefined): ConnectionSignInProps => ({
  provider: {
    id: "proton",
    name: "Proton Mail",
    services: [],
    method: { kind: "managed", readiness: { state: "ready" } },
    development: false,
  },
  attempt,
  begin: async () => {},
  submit: async () => {},
  cancel: async () => {},
  ui,
})

const detail = (
  step: Extract<ConnectionAttemptDetail, { live: true }>["step"],
  problem?: { en: string; ja: string },
): ConnectionAttemptDetail => ({
  live: true,
  attempt: {
    id: "att-1",
    provider: "proton",
    services: ["protonmail"],
    startedAt: 0,
    expiresAt: 1,
    state: { kind: "step", stepId: step.id },
  },
  step,
  ...(problem === undefined ? {} : { problem }),
})

const render = (attempt: ConnectionAttemptDetail | undefined, dictionary = en) =>
  renderToStaticMarkup(createElement(ProtonSignIn, { ...owner(attempt), t: translate(dictionary) }))

describe("the Proton sign-in screen", () => {
  const SIGNIN = {
    kind: "form",
    id: "signin",
    fields: [
      { key: "username", kind: "email", required: true, value: "bot@proton.me" },
      { key: "password", kind: "secret", required: true },
    ],
  } as const

  it("draws the sign-in form with bot-core's rows, input and buttons, the Proton name and the problem", () => {
    const html = render(
      detail(SIGNIN, {
        en: "The email or the password is not right.",
        ja: "メールアドレスかパスワードが違います。",
      }),
    )
    expect(html).toContain('data-dshp-step="signin"')
    expect(html).toContain("Proton Mail")
    expect(html).toContain('type="email"')
    expect(html).toContain('autoComplete="username"')
    expect(html).toContain('value="bot@proton.me"')
    expect(html).toContain('type="password"')
    expect(html).toContain('autoComplete="current-password"')
    expect(html).toContain('data-meta="danger"')
    expect(html).toContain("The email or the password is not right.")
    expect(html).toMatch(/data-variant="primary" type="submit" form="[^"]+"[^>]*>Sign in</)
    expect(html).toContain('data-variant="secondary" type="button">Cancel<')
    expect(html).not.toContain("dshp-button")
    expect(html).not.toContain("dshp-input")
    expect(html).not.toContain("Your password goes only to Bridge")
  })

  it("marks the form busy while the step is checked", () => {
    const busy = detail(SIGNIN)
    const html = render(
      busy.live
        ? { ...busy, attempt: { ...busy.attempt, state: { kind: "submitting", stepId: "signin" } } }
        : busy,
    )
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain("disabled")
  })

  it("draws the human check with a link to Proton, one line and a Continue button", () => {
    const html = render(
      detail({ kind: "open-url", id: "verify", url: "https://verify.proton.me/?token=x" }),
      ja,
    )
    expect(html).toContain('href="https://verify.proton.me/?token=x"')
    expect(html).toContain("確認ページを開く")
    expect(html).toContain("Proton の確認ページを開いて解いてから")
    expect(html).toContain('data-variant="primary" type="button">続ける<')
  })

  it("asks for the code with a numeric one-time-code field, in Japanese", () => {
    const html = render(
      detail(
        { kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] },
        {
          en: "The code is not right.",
          ja: "コードが違います。",
        },
      ),
      ja,
    )
    expect(html).toContain("2 段階認証のコード")
    expect(html).toContain('autoComplete="one-time-code"')
    expect(html).toContain('inputMode="numeric"')
    expect(html).toContain("コードが違います。")
  })

  it("keeps the browser from saving the mailbox password over the login password", () => {
    const html = render(
      detail({
        kind: "form",
        id: "mailbox",
        fields: [{ key: "password", kind: "secret", required: true }],
      }),
    )
    expect(html).toContain('autoComplete="off"')
  })

  it("says it is loading before the attempt arrives, and names an unknown step", () => {
    expect(render(undefined)).toContain("Loading…")
    expect(
      render(
        detail({
          kind: "form",
          id: "strange",
          fields: [{ key: "x", kind: "text", required: true }],
        }),
      ),
    ).toContain("This step of the sign-in is not known: strange")
  })
})

describe("the client entry", () => {
  it("registers the screen for the proton provider inside bot-core's sign-in slot", () => {
    const seen: unknown[] = []
    apply({
      effect: (setup) => void setup(),
      locale: {
        register(namespace, dictionaries) {
          seen.push(["locale", namespace, Object.keys(dictionaries)])
          return () => {}
        },
      },
      slots: {
        inject(key, register) {
          seen.push(["inject", key])
          register()
          return () => {}
        },
        register(options) {
          seen.push(["register", options])
          return () => {}
        },
      },
    })
    expect(seen).toEqual([
      ["locale", "bot-connector-proton", ["en", "ja"]],
      ["inject", "bot-core.connection.sign-in"],
      [
        "register",
        { name: "bot-core.connection.sign-in", key: "proton", locale: "bot-connector-proton" },
      ],
    ])
  })
})
