import { type ManagedSignInOutcome, SecretBytes } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import type {
  BridgeCalls,
  BridgeLoginEvent,
  BridgeUser,
} from "../../src/connector-proton/host/bridge/api"
import { createProtonAccounts } from "../../src/connector-proton/host/proton/accounts"
import { createLoginEvents } from "../../src/connector-proton/host/proton/logins"
import { createProtonSignIn, type PendingUndo } from "../../src/connector-proton/host/proton/signin"

const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}
const never = () => new AbortController().signal

const USER: BridgeUser = {
  id: "u1",
  username: "bot",
  state: "connected",
  addresses: ["bot@proton.me"],
  password: "bridge-password-22-bytes",
}

function world(answer: (name: string) => BridgeLoginEvent | undefined) {
  const logins = createLoginEvents({ later, answerMs: 1000 })
  const accounts = createProtonAccounts()
  const sent: Uint8Array[] = []
  const calls: string[] = []
  const undos: PendingUndo[] = []
  const warnings: string[] = []
  let reachable = true
  const reply = (name: string) => {
    calls.push(name)
    const event = answer(name)
    if (event !== undefined) setTimeout(() => logins.push(event), 1)
  }
  const bridge = {
    async login(request: { password: Uint8Array }) {
      sent.push(request.password)
      reply("login")
    },
    async login2fa(request: { code: Uint8Array }) {
      sent.push(request.code)
      reply("login2fa")
    },
    async loginAbort() {
      calls.push("loginAbort")
    },
    async user() {
      return USER
    },
    async logout() {
      if (!reachable) throw new Error("the connection to Proton Mail Bridge was closed")
      calls.push("logout")
    },
    async removeUser() {
      calls.push("removeUser")
    },
  } as unknown as BridgeCalls
  const signIn = createProtonSignIn({
    calls: () => bridge,
    accounts,
    logins,
    undoLater: (undo) => void undos.push(undo),
    warn: (message) => void warnings.push(message),
  })
  return {
    signIn,
    sent,
    calls,
    undos,
    warnings,
    cut: () => {
      reachable = false
    },
  }
}

function watchedSecret(text: string) {
  const secret = SecretBytes.from(new TextEncoder().encode(text))
  const made: SecretBytes[] = []
  const original = secret.base64.bind(secret)
  secret.base64 = () => {
    const copy = original()
    made.push(copy)
    return copy
  }
  return { secret, made }
}

describe("the secrets of a Proton sign-in", () => {
  for (const outcome of [
    "kept",
    "discarded",
    "stopped",
  ] as const satisfies readonly ManagedSignInOutcome[]) {
    it(`wipes the kept password when the sign-in ends as ${outcome}`, async () => {
      const w = world((name) =>
        name === "login" ? { kind: "finished", userId: "u1", wasSignedOut: false } : undefined,
      )
      const session = await w.signIn.begin({}, never())
      const { secret, made } = watchedSecret("correct horse")
      await session.submit(
        "signin",
        { text: { username: "bot@proton.me" }, secrets: { password: secret } },
        never(),
      )
      expect(made).toHaveLength(1)
      expect(made[0]?.spent).toBe(false)
      await session.end(outcome)
      expect(made[0]?.spent).toBe(true)
    })
  }

  it("fills the bytes it gave Bridge with zeros after each call", async () => {
    const w = world((name) =>
      name === "login"
        ? { kind: "tfa-requested" }
        : { kind: "finished", userId: "u1", wasSignedOut: false },
    )
    const session = await w.signIn.begin({}, never())
    await session.submit(
      "signin",
      {
        text: { username: "bot@proton.me" },
        secrets: { password: SecretBytes.from(new TextEncoder().encode("pw")) },
      },
      never(),
    )
    await session.submit(
      "code",
      { text: {}, secrets: { code: SecretBytes.from(new TextEncoder().encode("123456")) } },
      never(),
    )
    expect(w.sent).toHaveLength(2)
    for (const bytes of w.sent) {
      expect(bytes.length).toBeGreaterThan(0)
      expect(bytes.every((byte) => byte === 0)).toBe(true)
    }
    await session.end("kept")
  })

  it("refuses a sign-in that Bridge finished for another account", async () => {
    const w = world((name) =>
      name === "login" ? { kind: "finished", userId: "u1", wasSignedOut: false } : undefined,
    )
    const session = await w.signIn.begin({}, never())
    const turn = await session.submit(
      "signin",
      {
        text: { username: "someone@proton.me" },
        secrets: { password: SecretBytes.from(new TextEncoder().encode("pw")) },
      },
      never(),
    )
    expect(turn).toEqual({
      kind: "failed",
      reason: {
        en: "Proton Mail Bridge finished the sign-in of another account. Start again.",
        ja: "Proton Mail Bridge が別のアカウントのサインインを終えました。最初からやり直してください。",
      },
    })
    await session.end("stopped")
  })

  it("keeps an undo for later when Bridge cannot be reached, and says so", async () => {
    const w = world((name) =>
      name === "login" ? { kind: "finished", userId: "u1", wasSignedOut: false } : undefined,
    )
    const session = await w.signIn.begin({}, never())
    await session.submit(
      "signin",
      {
        text: { username: "bot@proton.me" },
        secrets: { password: SecretBytes.from(new TextEncoder().encode("pw")) },
      },
      never(),
    )
    w.cut()
    await session.end("discarded")
    expect(w.undos).toEqual([{ userId: "u1", before: undefined }])
    expect(w.warnings[0]).toMatch(/could not undo a sign-in in Bridge/)
  })

  it("ignores a login event that comes when no step waits for one", async () => {
    const w = world((name) => (name === "login" ? { kind: "tfa-requested" } : undefined))
    const session = await w.signIn.begin({}, never())
    const turn = await session.submit(
      "signin",
      {
        text: { username: "bot@proton.me" },
        secrets: { password: SecretBytes.from(new TextEncoder().encode("pw")) },
      },
      never(),
    )
    expect(turn).toMatchObject({ kind: "step", step: { id: "code" } })
    await session.end("stopped")
  })
})
