import type { ConnectionAttemptDetail, ConnectionAttemptView } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import {
  answerOf,
  draftOf,
  sentDraft,
  signInView,
} from "../../src/connector-proton/client/sign-in-model"

const attempt = (state: ConnectionAttemptView["state"]): ConnectionAttemptView => ({
  id: "att-1",
  provider: "proton",
  services: ["protonmail"],
  startedAt: 0,
  expiresAt: 1,
  state,
})

const live = (
  step: Extract<ConnectionAttemptDetail, { live: true }>["step"],
  state: ConnectionAttemptView["state"] = { kind: "step", stepId: step.id },
  problem?: { en: string; ja?: string },
): ConnectionAttemptDetail => ({
  live: true,
  attempt: attempt(state),
  step,
  ...(problem === undefined ? {} : { problem }),
})

const SIGNIN = {
  kind: "form",
  id: "signin",
  fields: [
    { key: "username", kind: "email", required: true, value: "bot@proton.me" },
    { key: "password", kind: "secret", required: true },
  ],
} as const

describe("the Proton sign-in screen model", () => {
  it("waits while there is no attempt yet, and ends with the attempt", () => {
    expect(signInView(undefined)).toEqual({ kind: "loading" })
    expect(
      signInView({
        live: false,
        attempt: attempt({ kind: "connected", connectionId: "c", at: 1 }),
      }),
    ).toEqual({
      kind: "ended",
    })
  })

  it("shows the sign-in form with its labels, the known email and the problem", () => {
    const problem = { en: "The email or the password is not right." }
    expect(signInView(live(SIGNIN, undefined, problem))).toEqual({
      kind: "form",
      stepId: "signin",
      title: "signin.title",
      action: "signin.submit",
      fields: [
        {
          key: "username",
          label: "field.email",
          input: "email",
          autoComplete: "username",
          value: "bot@proton.me",
        },
        {
          key: "password",
          label: "field.password",
          input: "password",
          autoComplete: "current-password",
        },
      ],
      problem,
      busy: false,
    })
  })

  it("is busy while the step is being checked", () => {
    const view = signInView(live(SIGNIN, { kind: "submitting", stepId: "signin" }))
    expect(view).toMatchObject({ kind: "form", busy: true })
  })

  it("shows the human check with its link", () => {
    expect(
      signInView(
        live({ kind: "open-url", id: "verify", url: "https://verify.proton.me/?token=x" }),
      ),
    ).toEqual({
      kind: "verify",
      url: "https://verify.proton.me/?token=x",
      busy: false,
    })
  })

  it("names the code and the mailbox password steps", () => {
    expect(
      signInView(
        live({ kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] }),
      ),
    ).toMatchObject({
      kind: "form",
      title: "code.title",
      fields: [
        { key: "code", label: "field.code", input: "one-time-code", autoComplete: "one-time-code" },
      ],
    })
    expect(
      signInView(
        live({
          kind: "form",
          id: "mailbox",
          fields: [{ key: "password", kind: "secret", required: true }],
        }),
      ),
    ).toMatchObject({
      kind: "form",
      title: "mailbox.title",
      fields: [{ label: "field.mailbox", input: "password" }],
    })
  })

  it("does not draw a step it does not know", () => {
    expect(
      signInView(
        live({ kind: "form", id: "other", fields: [{ key: "x", kind: "text", required: true }] }),
      ),
    ).toEqual({
      kind: "unknown",
      stepId: "other",
    })
  })

  it("starts the draft from the known values and answers only the fields of the step", () => {
    const view = signInView(live(SIGNIN))
    expect(draftOf(view)).toEqual({ username: "bot@proton.me", password: "" })
    expect(answerOf(view, { username: "  bot@proton.me ", password: "pw", extra: "x" })).toEqual({
      username: "bot@proton.me",
      password: "pw",
    })
    expect(
      answerOf(signInView(live({ kind: "open-url", id: "verify", url: "https://x" })), {}),
    ).toEqual({})
  })

  it("forgets the secrets of the draft once they are sent, and keeps the email", () => {
    const view = signInView(live(SIGNIN))
    expect(sentDraft(view, { username: "bot@proton.me", password: "pw" })).toEqual({
      username: "bot@proton.me",
      password: "",
    })
    const code = signInView(
      live({ kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] }),
    )
    expect(sentDraft(code, { code: "123456" })).toEqual({ code: "" })
  })
})
