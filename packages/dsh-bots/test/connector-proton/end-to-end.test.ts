import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { BotConnector, ConnectorJson } from "@loutres/dsh-bot-core"
import { botSubject } from "@loutres/dsh-bot-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  adminCall,
  type FakeAdminCommand,
  type FakeBridgeState,
  fakeBridgeProgram,
  PROTO_PATH,
} from "../../../../dev/fake-proton-bridge/index.js"
import { connectionsSetup, OWNER } from "../../../dsh-bot-core/test/connections-support"
import { settle } from "../../../dsh-bot-core/test/connectors-support"
import { createDownload } from "../../src/connector-proton/host/bridge/download"
import { LOADER, pathExists } from "../../src/connector-proton/host/bridge/host-check"
import { bridgeLayout } from "../../src/connector-proton/host/bridge/layout"
import { protonConnector } from "../../src/connector-proton/host/proton/connector"
import {
  createProtonRuntime,
  type ProtonRuntime,
} from "../../src/connector-proton/host/proton/runtime"
import type { MailAccount } from "../../src/mail/entries/imap"
import { memoryEnvironment } from "../mail/support/environment"
import { until } from "./support/bridge"
import {
  type DownloadServer,
  downloadServer,
  loopbackHttp,
  publishBridge,
  testLater,
  testSigner,
} from "./support/distribution"
import { fakeKeychainTools } from "./support/tools"

const download = createDownload({
  allowed: loopbackHttp,
  later: testLater,
  connectMs: 5000,
  idleMs: 5000,
})
const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

let root: string
let server: DownloadServer
let runtime: ProtonRuntime
let setup: ReturnType<typeof connectionsSetup>
let connector: BotConnector<undefined, MailAccount>

const layout = () => bridgeLayout(join(root, "data"), {})
const adminFile = () => join(layout().settings, "fake-admin.json")
const admin = (command: FakeAdminCommand, ...args: unknown[]) =>
  adminCall(adminFile(), command, ...args)
const fakeState = async () => (await admin("state")) as FakeBridgeState
const ready = () => until(() => runtime.provider.readiness.read().state === "ready", 1500)

const ACCOUNT = {
  id: "proton-user-1",
  username: "bot",
  password: "correct horse",
  addresses: ["bot@proton.me", "bot.alias@pm.me"],
  hv: true,
  totp: "246810",
  holdSync: true,
}

async function eventually<T>(work: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i += 1) {
    try {
      return await work()
    } catch (error) {
      if (i >= 100) throw error
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

const call = (tool: string, args: Record<string, unknown> = {}) =>
  setup.broker.call(
    {
      botId: "b1",
      sessionId: "main-1",
      caller: "main" as const,
      connectorId: "protonmail",
      tool,
      args: { account: "bot@proton.me", ...args } as never,
    },
    new AbortController().signal,
  )

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "pbe-"))
  server = await downloadServer()
  const signer = await testSigner()
  const program = new TextEncoder().encode(fakeBridgeProgram({ version: "9.9.9" }))
  const { release } = await publishBridge(server, signer, program)
  const tools = fakeKeychainTools(join(root, "tools"))
  runtime = createProtonRuntime({
    dataDirectory: join(root, "data"),
    release,
    protoPath: PROTO_PATH,
    host: { path: tools.directory },
    parentPid: process.pid,
    uid: process.getuid?.() ?? 0,
    platform: "linux",
    arch: "x64",
    download,
    exists: async (path) => path === LOADER || pathExists(path),
    later,
    now: Date.now,
    newId: () => `id-${Math.random().toString(36).slice(2)}`,
    warn: () => {},
    answerMs: 5000,
  })
  connector = protonConnector({
    now: Date.now,
    newId: () => `m${Math.random().toString(36).slice(2)}`,
  })
  setup = connectionsSetup({
    providers: [runtime.provider],
    connectors: [connector as BotConnector<unknown, unknown>],
    fetch: async () => {
      throw new Error("no OAuth here")
    },
    environment: memoryEnvironment(),
    now: Date.now,
  })
  runtime.start()
}, 60_000)

afterAll(async () => {
  await runtime.stop()
  setup.stopStatus()
  setup.stopRemovals()
  await server.close()
  rmSync(root, { recursive: true, force: true })
})

describe("the Proton connector against a fake Bridge", () => {
  it("installs Bridge, starts it headless in its own environment and sets it up", async () => {
    expect(runtime.provider.readiness.read().state).toBe("preparing")
    await ready()
    const launch = JSON.parse(
      readFileSync(join(layout().data, "protonmail", "bridge-v3", "fake-launch.json"), "utf8"),
    ) as { args: string[]; environment: string[]; cwd: string }
    expect(launch.args).toEqual(["--grpc", "--no-window", "--parent-pid", String(process.pid)])
    expect(launch.cwd).toBe(layout().home)
    expect(launch.environment.filter((key) => key !== "NODE_OPTIONS")).toEqual([
      "DBUS_SESSION_BUS_ADDRESS",
      "GNUPGHOME",
      "HOME",
      "PASSWORD_STORE_DIR",
      "PATH",
      "TMPDIR",
      "XDG_CACHE_HOME",
      "XDG_CONFIG_HOME",
      "XDG_DATA_HOME",
    ])
    const state = await fakeState()
    expect(state.settings).toEqual({ autoUpdate: false, autostart: false, telemetryDisabled: true })
    expect(state.calls.slice(0, 4)).toEqual(["RunEventStream", "Version", "Version", "GuiReady"])
    expect(await admin("autostartFile")).toBe(false)
    expect(readFileSync(join(layout().pass, ".gpg-id"), "utf8").trim()).toMatch(/^[0-9A-F]{40}$/)
  }, 30_000)

  it("signs an account in through the human check and the code", async () => {
    await admin("addAccount", ACCOUNT)
    const begun = await setup.panel.begin(OWNER, {
      provider: "proton",
      services: ["protonmail"],
      subject: botSubject("b1"),
    })
    expect(setup.managed.detail(begun.id)).toMatchObject({ live: true, step: { id: "signin" } })
    await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "bot@proton.me", password: "correct horse" },
    })
    expect(setup.managed.detail(begun.id)).toMatchObject({
      live: true,
      step: {
        kind: "open-url",
        id: "verify",
        url: "https://verify.proton.me/?methods=captcha&token=fake-proton-user-1",
      },
    })
    await setup.panel.submit(OWNER, begun.id, "verify", { values: {} })
    expect(setup.managed.detail(begun.id)).toMatchObject({ live: true, step: { id: "code" } })
    await setup.panel.submit(OWNER, begun.id, "code", { values: { code: "000000" } })
    expect(setup.managed.detail(begun.id)).toMatchObject({
      live: true,
      step: { id: "code" },
      problem: { en: "The code is not right. Try the new code." },
    })
    await setup.panel.submit(OWNER, begun.id, "code", { values: { code: "246810" } })
    expect(setup.managed.detail(begun.id).attempt.state.kind).toBe("connected")
    const [connection] = setup.connectionStore.list()
    expect(connection).toMatchObject({
      provider: "proton",
      account: { subject: "proton-user-1", email: "bot@proton.me" },
      authority: { kind: "managed", reference: { bridgeUserId: "proton-user-1" } },
      status: "active",
    })
    await setup.senderPolicies.setUnknown(connection?.id ?? "", "allow")
    await setup.settings.configure(botSubject("b1"), connector as BotConnector<unknown, unknown>, {
      enabled: true,
      values: {},
      events: "queue",
    })
    await settle()
  }, 30_000)

  it("refuses tools while Bridge syncs the account, then serves them", async () => {
    await expect(call("list_folders")).rejects.toThrow("still syncing this account")
    await admin("finishSync", "proton-user-1")
    const reply = (await eventually(() => call("list_folders"))) as {
      data?: { result?: { folders?: { path: string }[] } }
    }
    const paths = (reply.data?.result?.folders ?? []).map((folder) => folder.path)
    expect(paths).toEqual(expect.arrayContaining(["INBOX", "Sent", "Drafts", "All Mail"]))
  }, 30_000)

  it("tells a new message as an event with a verified sender", async () => {
    const record = setup.connectionStore.list()[0]
    if (record === undefined) throw new Error("no connection")
    const events = connector.events
    if (events === undefined) throw new Error("no events")
    const poll = async (cursor: ConnectorJson | undefined) => {
      const opened = await setup.open(record, new AbortController().signal)
      try {
        return await events.poll(
          { connection: opened.connection as never, signal: new AbortController().signal },
          cursor,
        )
      } finally {
        await opened.release()
      }
    }
    const first = await poll(undefined)
    await admin(
      "deliverExternal",
      "bot@proton.me",
      [
        "From: Ann <ann@example.com>",
        "To: bot@proton.me",
        "Subject: Hello",
        "Message-ID: <hello@example.com>",
        "",
        "Hi",
        "",
      ].join("\r\n"),
      { dmarc: "pass" },
    )
    const second = await poll(first.cursor)
    expect(second.events).toHaveLength(1)
    expect(second.events[0]).toMatchObject({
      kind: "protonmail.message.received",
      sender: { kind: "external", address: "ann@example.com", verified: true },
    })
  }, 30_000)

  it("sends only after the owner approves, and lists who the bot wrote to", async () => {
    const before = setup.ledger.list("b1").length
    const pending = call("send", { to: ["bob@example.com"], subject: "Report", body: "Done." })
    pending.catch(() => {})
    await until(() => setup.ledger.list("b1").length > before, 500)
    expect((await fakeState()).submissions).toEqual([])
    await setup.clock.advance(11 * 60_000)
    await pending
    const action = setup.ledger.list("b1").at(-1)
    if (action === undefined) throw new Error("the send made no action")
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: action.id,
      decision: "approve",
      origin: { kind: "web" },
    })
    await until(() => setup.ledger.get(action.id)?.status.state === "succeeded", 500)
    expect((await fakeState()).submissions).toEqual([
      { from: "bot@proton.me", recipients: ["bob@example.com"] },
    ])
    const record = setup.connectionStore.list()[0]
    const senders = connector.senders
    if (record === undefined || senders === undefined) throw new Error("no senders")
    const opened = await setup.open(record, new AbortController().signal)
    try {
      const found = await senders.recipients({
        connection: opened.connection as never,
        limit: 50,
        signal: new AbortController().signal,
      })
      expect(JSON.stringify(found.recipients)).toContain("bob@example.com")
    } finally {
      await opened.release()
    }
  }, 30_000)

  it("replies from the address the message was sent to", async () => {
    await admin(
      "deliverExternal",
      "bot@proton.me",
      [
        "From: Ann <ann@example.com>",
        "To: bot.alias@pm.me",
        "Subject: Alias mail",
        "Message-ID: <alias@example.com>",
        "",
        "Hello alias",
        "",
      ].join("\r\n"),
      { dmarc: "pass" },
    )
    const found = (await eventually(() => call("search", { subject: "Alias mail" }))) as {
      data?: { result?: { messages?: { id: string }[] } }
    }
    const id = found.data?.result?.messages?.[0]?.id
    if (id === undefined) throw new Error("the delivered mail is not found")
    const before = setup.ledger.list("b1").length
    const pending = call("reply", {
      message_id: id,
      body: "Yes.",
      reply_all: false,
      quote: false,
    })
    pending.catch(() => {})
    await until(() => setup.ledger.list("b1").length > before, 500)
    await setup.clock.advance(11 * 60_000)
    await pending
    const action = setup.ledger.list("b1").at(-1)
    if (action === undefined) throw new Error("the reply made no action")
    expect(action.preview.fields).toContainEqual({ label: "From", value: "bot.alias@pm.me" })
    await setup.broker.recordDecision({
      botId: "b1",
      actionId: action.id,
      decision: "approve",
      origin: { kind: "web" },
    })
    await until(() => setup.ledger.get(action.id)?.status.state === "succeeded", 500)
    expect((await fakeState()).submissions.at(-1)).toEqual({
      from: "bot.alias@pm.me",
      recipients: ["ann@example.com"],
    })
    const sentCopy = (await eventually(() =>
      call("search", { folder: "Sent", subject: "Re: Alias mail" }),
    )) as { data?: { result?: { messages?: { id: string }[] } } }
    const sentId = sentCopy.data?.result?.messages?.[0]?.id
    if (sentId === undefined) throw new Error("the sent mail is not in Sent")
    const sentMail = (await call("get_message", { message_id: sentId })) as { text?: string }
    expect(sentMail.text).toContain("From: bot.alias@pm.me")
  }, 30_000)

  it("marks the connection for a new sign-in when Proton signs the account out", async () => {
    await admin("signOut", "proton-user-1")
    await until(() => setup.connectionStore.list()[0]?.status === "needs-reauth", 500)
  }, 30_000)

  it("signs the same account in again", async () => {
    const id = setup.connectionStore.list()[0]?.id ?? ""
    const begun = await setup.panel.begin(OWNER, {
      provider: "proton",
      connectionId: id,
      subject: botSubject("b1"),
    })
    await setup.panel.submit(OWNER, begun.id, "signin", {
      values: { username: "bot@proton.me", password: "correct horse" },
    })
    await setup.panel.submit(OWNER, begun.id, "verify", { values: {} })
    await setup.panel.submit(OWNER, begun.id, "code", { values: { code: "246810" } })
    expect(setup.managed.detail(begun.id).attempt.state.kind).toBe("connected")
    await until(() => setup.connectionStore.list()[0]?.status === "active", 500)
    await admin("finishSync", "proton-user-1")
  }, 30_000)

  it("follows Bridge when it restarts itself, with a new token and certificate", async () => {
    const before = await fakeState()
    await admin("restart")
    await until(() => runtime.provider.readiness.read().state !== "ready", 500)
    await ready()
    const after = await eventually(async () => {
      const state = await fakeState()
      if (state.generation === before.generation) throw new Error("the old Bridge still answers")
      return state
    })
    expect(after.generation).toBe(before.generation + 1)
    expect(after.users).toEqual([{ id: "proton-user-1", state: "CONNECTED" }])
    const reply = (await eventually(() => call("list_folders"))) as { data?: unknown }
    expect(reply.data).toBeDefined()
  }, 30_000)

  it("removes the account from Bridge when it is disconnected", async () => {
    const id = setup.connectionStore.list()[0]?.id ?? ""
    expect(await setup.panel.disconnect(OWNER, id)).toEqual({ connectionId: id, revoked: true })
    expect((await fakeState()).users).toEqual([])
  }, 30_000)

  it("refuses a second sign-in while one runs", async () => {
    const first = await setup.panel.begin(OWNER, {
      provider: "proton",
      services: ["protonmail"],
      subject: botSubject("b1"),
    })
    await expect(
      setup.panel.begin(OWNER, {
        provider: "proton",
        services: ["protonmail"],
        subject: botSubject("b1"),
      }),
    ).rejects.toThrow("Another Proton account is signing in now")
    await setup.panel.cancel(OWNER, first.id)
  }, 30_000)

  it("quits Bridge when it stops, and stops its gpg-agent", async () => {
    const { pid } = JSON.parse(readFileSync(adminFile(), "utf8")) as { pid: number }
    const kills = () =>
      readFileSync(join(layout().gnupg, "gpgconf-calls"), "utf8")
        .trim()
        .split("\n")
        .filter((line) => line === "--kill gpg-agent").length
    const before = kills()
    await runtime.stop()
    expect(kills()).toBe(before + 1)
    await until(() => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    }, 500)
  }, 30_000)
})
