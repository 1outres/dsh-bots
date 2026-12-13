import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createProtonState } from "../../src/connector-proton/host/proton/state"
import {
  answer,
  BOT_ACCOUNT,
  type InProcessBridge,
  inProcessBridge,
  never,
  until,
} from "./support/bridge"

let bridge: InProcessBridge | undefined
afterEach(async () => {
  await bridge?.close()
  bridge = undefined
})

const start = async (accounts?: Parameters<typeof inProcessBridge>[0]) => {
  bridge = await inProcessBridge(accounts)
  return bridge
}

const SIGNIN = {
  kind: "form",
  id: "signin",
  fields: [
    { key: "username", kind: "email", required: true },
    { key: "password", kind: "secret", required: true },
  ],
}

const syncStarted = (fake: InProcessBridge["fake"]) =>
  until(() => JSON.stringify(fake.sent).includes("syncStartedEvent"))

const signin = (username = "bot@proton.me", password = BOT_ACCOUNT.password) =>
  answer({ username }, { password })

describe("signing in to Proton through Bridge", () => {
  it("signs a plain account in and names it by its Proton user id", async () => {
    const { state, fake } = await start()
    const session = await state.signIn.begin({}, never())
    expect(session.first).toEqual(SIGNIN)
    const turn = await session.submit("signin", signin(), never())
    expect(turn).toEqual({
      kind: "done",
      account: { subject: "user-bot", email: "bot@proton.me", displayName: "bot" },
      reference: { bridgeUserId: "user-bot" },
    })
    await session.end("kept")
    expect(state.accounts.read("user-bot")).toEqual({ kind: "active" })
    const login = fake.calls.find((call) => call.name === "Login")?.request as { password: Buffer }
    expect(Buffer.from(login.password).toString()).toBe(
      Buffer.from(BOT_ACCOUNT.password).toString("base64"),
    )
  })

  it("asks again with a problem when the password is wrong, keeping the email", async () => {
    const { state } = await start()
    const session = await state.signIn.begin({}, never())
    const turn = await session.submit("signin", signin("bot@proton.me", "wrong"), never())
    expect(turn).toEqual({
      kind: "step",
      step: {
        kind: "form",
        id: "signin",
        fields: [
          { key: "username", kind: "email", required: true, value: "bot@proton.me" },
          { key: "password", kind: "secret", required: true },
        ],
      },
      problem: {
        en: "The email or the password is not right.",
        ja: "メールアドレスかパスワードが違います。",
      },
    })
    expect((await session.submit("signin", signin(), never())).kind).toBe("done")
    await session.end("kept")
  })

  it("opens the human check, then signs in with the same password, the code and the mailbox password", async () => {
    const { state, fake } = await start([
      { ...BOT_ACCOUNT, hv: true, totp: "123456", mailboxPassword: "mailbox" },
    ])
    const session = await state.signIn.begin({}, never())
    const secret = answer({ username: "bot@proton.me" }, { password: BOT_ACCOUNT.password })
    expect(await session.submit("signin", secret, never())).toEqual({
      kind: "step",
      step: {
        kind: "open-url",
        id: "verify",
        url: "https://verify.proton.me/?methods=captcha&token=fake-user-bot",
      },
    })
    expect(secret.secrets.password?.spent).toBe(false)
    secret.secrets.password?.wipe()
    expect(await session.submit("verify", answer({}), never())).toEqual({
      kind: "step",
      step: { kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] },
    })
    const logins = fake.calls.filter((call) => call.name === "Login")
    const again = logins[1]?.request as { useHvDetails?: boolean; password: Buffer }
    expect(again.useHvDetails).toBe(true)
    expect(Buffer.from(again.password).toString()).toBe(
      Buffer.from(BOT_ACCOUNT.password).toString("base64"),
    )
    expect(await session.submit("code", answer({}, { code: "000000" }), never())).toEqual({
      kind: "step",
      step: { kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] },
      problem: {
        en: "The code is not right. Try the new code.",
        ja: "コードが違います。新しいコードを入力してください。",
      },
    })
    expect(await session.submit("code", answer({}, { code: "123456" }), never())).toEqual({
      kind: "step",
      step: {
        kind: "form",
        id: "mailbox",
        fields: [{ key: "password", kind: "secret", required: true }],
      },
    })
    const done = await session.submit("mailbox", answer({}, { password: "mailbox" }), never())
    expect(done.kind).toBe("done")
    await session.end("kept")
  })

  it("refuses a free account with the reason", async () => {
    const { state } = await start([{ ...BOT_ACCOUNT, free: true }])
    const session = await state.signIn.begin({}, never())
    expect(await session.submit("signin", signin(), never())).toEqual({
      kind: "failed",
      reason: {
        en: "Proton Mail Bridge needs a paid Proton plan. This account is on the free plan.",
        ja: "Bridge は Proton の有料プランが必要です。このアカウントは無料プランです。",
      },
    })
    await session.end("stopped")
  })

  it("refuses an account that signs in only with a security key", async () => {
    const { state, fake } = await start([{ ...BOT_ACCOUNT, fidoOnly: true }])
    const session = await state.signIn.begin({}, never())
    const turn = await session.submit("signin", signin(), never())
    expect(turn).toEqual({
      kind: "failed",
      reason: {
        en: "This account signs in only with a security key, which Bridge cannot use here. Turn on an authenticator app (TOTP) for it in Proton.",
        ja: "セキュリティキーだけでサインインするアカウントは使えません。Proton の設定で認証アプリ（TOTP）を有効にしてください。",
      },
    })
    expect(fake.calls.map((call) => call.name)).toContain("LoginAbort")
    await session.end("stopped")
  })

  it("runs one sign-in at a time", async () => {
    const { state } = await start()
    const first = await state.signIn.begin({}, never())
    await expect(state.signIn.begin({}, never())).rejects.toThrow(
      "Another Proton account is signing in now. Finish or cancel that sign-in first.",
    )
    await first.end("stopped")
    const second = await state.signIn.begin({}, never())
    await second.end("stopped")
  })

  it("aborts the login in Bridge when the sign-in stops halfway", async () => {
    const { state, fake } = await start([{ ...BOT_ACCOUNT, totp: "123456" }])
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("stopped")
    expect(fake.calls.at(-1)?.name).toBe("LoginAbort")
  })

  it("removes the user it added when bot-core discards the account", async () => {
    const { state, connection } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("discarded")
    expect(await connection.users()).toEqual([])
  })

  it("leaves a user that was already signed in when bot-core discards it", async () => {
    const { state, connection } = await start()
    const first = await state.signIn.begin({}, never())
    await first.submit("signin", signin(), never())
    await first.end("kept")
    const second = await state.signIn.begin({}, never())
    expect((await second.submit("signin", signin(), never())).kind).toBe("done")
    await second.end("discarded")
    expect((await connection.users()).map((user) => user.state)).toEqual(["connected"])
  })

  it("refuses another account when signing in again, and undoes it", async () => {
    const { state, connection } = await start([
      BOT_ACCOUNT,
      { id: "user-other", username: "other", password: "pw", addresses: ["other@proton.me"] },
    ])
    const session = await state.signIn.begin(
      {
        again: { connectionId: "c1", subject: "user-bot", reference: { bridgeUserId: "user-bot" } },
      },
      never(),
    )
    const turn = await session.submit(
      "signin",
      answer({ username: "other@proton.me" }, { password: "pw" }),
      never(),
    )
    expect(turn).toEqual({
      kind: "failed",
      reason: {
        en: "You signed in to another Proton account. Sign in again with the account of this connection.",
        ja: "別の Proton アカウントでサインインしました。このつながりのアカウントでサインインし直してください。",
      },
    })
    await session.end("stopped")
    expect(await connection.users()).toEqual([])
  })

  it("keeps the account syncing until Bridge has synced it", async () => {
    const { state, fake } = await start([{ ...BOT_ACCOUNT, holdSync: true }])
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    expect(state.accounts.syncing("user-bot")).toBe(true)
    await syncStarted(fake)
    fake.admin.finishSync("user-bot")
    await until(() => !state.accounts.syncing("user-bot"))
  })
})

describe("the sign-in answers of Bridge", () => {
  const begin = async (account: Partial<typeof BOT_ACCOUNT> & Record<string, unknown>) => {
    const { state, fake } = await start([{ ...BOT_ACCOUNT, ...account }])
    return { state, fake, session: await state.signIn.begin({}, never()) }
  }
  const signinWithEmail = {
    kind: "form",
    id: "signin",
    fields: [
      { key: "username", kind: "email", required: true, value: "bot@proton.me" },
      { key: "password", kind: "secret", required: true },
    ],
  }

  it("asks for the mailbox password again when it is wrong", async () => {
    const { session } = await begin({ mailboxPassword: "mailbox" })
    await session.submit("signin", signin(), never())
    expect(await session.submit("mailbox", answer({}, { password: "nope" }), never())).toEqual({
      kind: "step",
      step: {
        kind: "form",
        id: "mailbox",
        fields: [{ key: "password", kind: "secret", required: true }],
      },
      problem: {
        en: "The mailbox password is not right.",
        ja: "メールボックスのパスワードが違います。",
      },
    })
    expect(
      (await session.submit("mailbox", answer({}, { password: "mailbox" }), never())).kind,
    ).toBe("done")
    await session.end("kept")
  })

  it("goes back to the first step with the email when the human check fails", async () => {
    const { session } = await begin({ hv: true, hvFails: true })
    await session.submit("signin", signin(), never())
    expect(await session.submit("verify", answer({}), never())).toEqual({
      kind: "step",
      step: signinWithEmail,
      problem: {
        en: "The human check did not pass. Sign in again.",
        ja: "人間確認が通りませんでした。もう一度サインインしてください。",
      },
    })
    await session.end("stopped")
  })

  it("goes back to the first step with the email when Bridge cannot reach Proton", async () => {
    const { session } = await begin({ connectionError: true })
    expect(await session.submit("signin", signin(), never())).toMatchObject({
      kind: "step",
      step: signinWithEmail,
      problem: { en: "Proton Mail Bridge could not reach Proton. Try again." },
    })
    await session.end("stopped")
  })

  it("ends when Proton stops the two-step check", async () => {
    const { session, fake } = await begin({ totp: "123456", tfaAbort: true })
    await session.submit("signin", signin(), never())
    expect(await session.submit("code", answer({}, { code: "123456" }), never())).toEqual({
      kind: "failed",
      reason: {
        en: "Proton stopped the sign-in. Start it again.",
        ja: "Proton がサインインを止めました。最初からやり直してください。",
      },
    })
    expect(fake.calls.at(-1)?.name).toBe("LoginAbort")
    await session.end("stopped")
  })

  it("shows a new human check when Proton asks for one again", async () => {
    const { session } = await begin({ hv: true, hvAgain: true })
    await session.submit("signin", signin(), never())
    expect(await session.submit("verify", answer({}), never())).toEqual({
      kind: "step",
      step: {
        kind: "open-url",
        id: "verify",
        url: "https://verify.proton.me/?methods=captcha&token=again-user-bot",
      },
    })
    await session.end("stopped")
  })

  it("asks for the code when Bridge offers the code or a security key", async () => {
    const { session } = await begin({ totp: "123456", tfaOrFido: true })
    expect(await session.submit("signin", signin(), never())).toEqual({
      kind: "step",
      step: { kind: "form", id: "code", fields: [{ key: "code", kind: "code", required: true }] },
    })
    await session.end("stopped")
  })

  it("refuses a human check link that is not https", async () => {
    const { session, fake } = await begin({ hv: true, hvUrl: "http://verify.example/" })
    expect(await session.submit("signin", signin(), never())).toEqual({
      kind: "failed",
      reason: {
        en: "Proton gave a human check link that is not https.",
        ja: "Proton の人間確認のリンクが https ではありません。",
      },
    })
    expect(fake.calls.at(-1)?.name).toBe("LoginAbort")
    await session.end("stopped")
  })

  it("aborts the login when Bridge does not answer in time", async () => {
    const { session, fake } = await begin({ silent: true })
    await expect(session.submit("signin", signin(), never())).rejects.toThrow(
      "Proton Mail Bridge did not answer the sign-in in time",
    )
    await session.end("stopped")
    expect(fake.calls.at(-1)?.name).toBe("LoginAbort")
  })

  it("aborts a started login before it starts over from the first step", async () => {
    const { session, fake } = await begin({ totp: "123456" })
    await session.submit("signin", signin(), never())
    await session.submit("signin", signin(), never())
    const names = fake.calls.map((call) => call.name)
    expect(names.slice(names.indexOf("Login"))).toEqual(["Login", "LoginAbort", "Login"])
    await session.end("stopped")
  })
})

describe("the account states", () => {
  it("reads the accounts only after Bridge has loaded them", async () => {
    const { state, connection, fake } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    fake.admin.holdLoad()
    state.connecting()
    let done = false
    const connected = state.connected(connection).then(() => {
      done = true
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(done).toBe(false)
    fake.admin.finishLoad()
    await connected
    expect(state.accounts.read("user-bot")).toEqual({ kind: "active" })
  })

  it("gives up when Bridge does not load its users in time", async () => {
    const { connection, fake } = await start()
    fake.admin.holdLoad()
    const slow = createProtonState({
      calls: () => connection,
      certificates: mkdtempSync(join(tmpdir(), "pbc-")),
      newId: () => "tls-x",
      later: (work, ms) => {
        const timer = setTimeout(work, ms)
        return () => clearTimeout(timer)
      },
      answerMs: 1000,
      usersMs: 100,
      warn: () => {},
    })
    slow.connecting()
    await expect(slow.connected(connection)).rejects.toThrow(
      "Proton Mail Bridge did not finish loading its accounts in time",
    )
  })

  it("marks an account failing when Bridge reports a bad event for it", async () => {
    const { state, fake } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    fake.admin.badEvent("user-bot", "the event stream is broken")
    await until(() => state.accounts.read("user-bot").kind === "failing")
    expect(state.accounts.read("user-bot")).toEqual({
      kind: "failing",
      reason:
        "Proton Mail Bridge could not follow the changes of this account: the event stream is broken",
    })
  })

  it("forgets what was syncing when it connects to a new Bridge", async () => {
    const { state, connection, fake } = await start([{ ...BOT_ACCOUNT, holdSync: true }])
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    await syncStarted(fake)
    expect(state.accounts.syncing("user-bot")).toBe(true)
    state.connecting()
    expect(state.accounts.syncing("user-bot")).toBe(false)
    state.event({ kind: "sync-started", userId: "user-bot" })
    state.event({ kind: "users-loaded" })
    await state.connected(connection)
    expect(state.accounts.syncing("user-bot")).toBe(true)
  })

  it("follows Bridge when Proton signs an account out, and when the user goes away", async () => {
    const { state, fake, connection } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    const changed: string[] = []
    state.accounts.subscribe((subject) => changed.push(subject))
    fake.admin.signOut("user-bot")
    await until(() => state.accounts.read("user-bot").kind === "signed-out")
    expect(state.accounts.read("user-bot")).toEqual({
      kind: "signed-out",
      reason:
        "Proton signed this account out of Proton Mail Bridge, for example after a password change",
    })
    expect(changed).toContain("user-bot")
    await connection.removeUser("user-bot")
    await until(() => state.accounts.read("user-bot").kind === "missing")
  })
})

describe("opening an account", () => {
  const account = {
    connectionId: "c1",
    subject: "user-bot",
    reference: { bridgeUserId: "user-bot" },
  }

  it("gives the IMAP and SMTP access with the exported certificate", async () => {
    const { state, fake } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    await until(() => !state.accounts.syncing("user-bot"))
    const opening = await state.open(account, never())
    if (!opening.ok) throw new Error(opening.reason)
    const { mailbox, addresses } = opening.access
    expect(addresses).toEqual(["bot@proton.me", "bot.alias@pm.me"])
    expect(mailbox.username).toBe("bot@proton.me")
    expect(mailbox.password).toHaveLength(22)
    expect(mailbox.imap).toMatchObject({
      host: "127.0.0.1",
      tls: "starttls",
      certificate: fake.certificate,
    })
    expect(mailbox.smtp).toMatchObject({
      host: "127.0.0.1",
      tls: "starttls",
      certificate: fake.certificate,
    })
    await opening.release()
  })

  it("refuses while Bridge still syncs the account", async () => {
    const { state, fake } = await start([{ ...BOT_ACCOUNT, holdSync: true }])
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    expect(await state.open(account, never())).toEqual({
      ok: false,
      reason: "Proton Mail Bridge is still syncing this account. Try again in a minute.",
    })
    await syncStarted(fake)
    fake.admin.finishSync("user-bot")
    await until(() => !state.accounts.syncing("user-bot"))
    expect((await state.open(account, never())).ok).toBe(true)
  })

  it("refuses a signed-out or missing account", async () => {
    const { state, fake } = await start()
    expect(await state.open(account, never())).toEqual({
      ok: false,
      reason: "Proton Mail Bridge no longer has this account",
    })
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    fake.admin.signOut("user-bot")
    await until(() => state.accounts.read("user-bot").kind === "signed-out")
    expect(await state.open(account, never())).toEqual({
      ok: false,
      reason:
        "Proton signed this account out of Proton Mail Bridge, for example after a password change",
    })
  })
})

describe("removing an account", () => {
  const account = {
    connectionId: "c1",
    subject: "user-bot",
    reference: { bridgeUserId: "user-bot" },
  }

  it("logs the user out of Bridge and removes it, and is done when it is already gone", async () => {
    const { state, fake, connection } = await start()
    const session = await state.signIn.begin({}, never())
    await session.submit("signin", signin(), never())
    await session.end("kept")
    expect(await state.remove(account, never())).toEqual({ removed: true })
    expect(fake.calls.map((call) => call.name).slice(-2)).toEqual(["LogoutUser", "RemoveUser"])
    expect(await connection.users()).toEqual([])
    expect(await state.remove(account, never())).toEqual({ removed: true })
  })
})
