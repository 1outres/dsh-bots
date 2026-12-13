import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { OTHER_CERTIFICATE } from "../../../../dev/fake-mail/index.js"
import {
  createFakeBridge,
  type FakeBridge,
  PROTO_PATH,
} from "../../../../dev/fake-proton-bridge/index.js"
import type { BridgeConnection, BridgeEvent } from "../../src/connector-proton/host/bridge/api"
import { connectBridge } from "../../src/connector-proton/host/bridge/grpc"
import { parseServerConfig } from "../../src/connector-proton/host/bridge/server-config"

const base64 = (text: string) => new TextEncoder().encode(Buffer.from(text).toString("base64"))

let root: string
let fake: FakeBridge
let connections: BridgeConnection[]

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "pbg-"))
  fake = await createFakeBridge({ config: root, data: root, tmp: root, version: "3.27.2" })
  connections = []
})
afterEach(async () => {
  for (const connection of connections) await connection.close()
  await fake.close()
  rmSync(root, { recursive: true, force: true })
})

const config = () => parseServerConfig(readFileSync(fake.serverConfigPath, "utf8"), root)

async function connect(events: BridgeEvent[] = [], given = config()) {
  const connection = await connectBridge({
    config: given,
    protoPath: PROTO_PATH,
    now: Date.now,
    readyTimeoutMs: 1000,
    onEvent: (event) => events.push(event),
  })
  connections.push(connection)
  return connection
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10))
  expect(check()).toBe(true)
}

describe("the server config", () => {
  it("reads the socket, the certificate and the token", () => {
    expect(config()).toEqual({
      socketPath: fake.socketPath,
      certificate: fake.certificate,
      token: fake.token,
    })
  })

  it("refuses a config without a socket", () => {
    expect(() =>
      parseServerConfig(JSON.stringify({ port: 0, cert: "x", token: "t" }), root),
    ).toThrow("grpcServerConfig.json has no socket path")
    expect(() => parseServerConfig("{", root)).toThrow("grpcServerConfig.json is not JSON")
  })

  it("refuses a socket outside Bridge's own tmp directory", () => {
    const text = readFileSync(fake.serverConfigPath, "utf8")
    expect(() => parseServerConfig(text, "/elsewhere")).toThrow(
      "grpcServerConfig.json names a socket outside /elsewhere",
    )
  })
})

describe("the gRPC client", () => {
  it("connects with the pinned certificate and the token, and reads and changes settings", async () => {
    const bridge = await connect()
    await bridge.guiReady()
    expect(await bridge.version()).toBe("3.27.2")
    expect(await bridge.automaticUpdate()).toBe(true)
    await bridge.setAutomaticUpdate(false)
    await bridge.setAutostart(false)
    await bridge.setTelemetryDisabled(true)
    expect(await bridge.automaticUpdate()).toBe(false)
    expect(await bridge.autostart()).toBe(false)
    expect(await bridge.telemetryDisabled()).toBe(true)
    expect(await bridge.currentKeychain()).toBe("pass-app")
    expect(await bridge.users()).toEqual([])
    expect(await bridge.user("nobody")).toBeUndefined()
    const ports = await bridge.mailServerSettings()
    expect(ports.imapTls).toBe("starttls")
    expect(ports.smtpTls).toBe("starttls")
    expect(ports.imapPort).toBeGreaterThan(0)
    const call = fake.calls.find((each) => each.name === "RunEventStream")
    expect(call?.request).toEqual({ ClientPlatform: "dsh-bots" })
  })

  it("refuses a server whose certificate is not the pinned one", async () => {
    await expect(connect([], { ...config(), certificate: OTHER_CERTIFICATE })).rejects.toThrow(
      "could not reach Proton Mail Bridge",
    )
  })

  it("refuses to go on with a wrong token", async () => {
    await expect(connect([], { ...config(), token: "wrong" })).rejects.toThrow(
      "Proton Mail Bridge refused the token",
    )
  })

  it("turns login events into the connector's events", async () => {
    fake.admin.addAccount({
      id: "user-1",
      username: "bot",
      password: "secret",
      addresses: ["bot@proton.me", "alias@pm.me"],
      hv: true,
      totp: "123456",
    })
    const events: BridgeEvent[] = []
    const bridge = await connect(events)
    await bridge.login({ username: "bot@proton.me", password: base64("secret") })
    await until(() => events.some((event) => event.kind === "login"))
    expect(events.find((event) => event.kind === "login")).toEqual({
      kind: "login",
      login: {
        kind: "hv-requested",
        url: "https://verify.proton.me/?methods=captcha&token=fake-user-1",
      },
    })
    await bridge.login({
      username: "bot@proton.me",
      password: base64("secret"),
      useHvDetails: true,
    })
    await until(() => events.filter((event) => event.kind === "login").length === 2)
    expect(events.filter((event) => event.kind === "login")[1]).toEqual({
      kind: "login",
      login: { kind: "tfa-requested" },
    })
    await bridge.login2fa({ username: "bot@proton.me", code: base64("000000") })
    await until(() => events.filter((event) => event.kind === "login").length === 3)
    expect(events.filter((event) => event.kind === "login")[2]).toEqual({
      kind: "login",
      login: { kind: "error", error: "tfa", message: "" },
    })
    await bridge.login2fa({ username: "bot@proton.me", code: base64("123456") })
    await until(() => events.some((event) => event.kind === "sync-finished"))
    expect(events.filter((event) => event.kind !== "other").slice(-3)).toEqual([
      { kind: "login", login: { kind: "finished", userId: "user-1", wasSignedOut: false } },
      { kind: "sync-started", userId: "user-1" },
      { kind: "sync-finished", userId: "user-1" },
    ])
    const [user] = await bridge.users()
    expect(user).toMatchObject({
      id: "user-1",
      username: "bot",
      state: "connected",
      addresses: ["bot@proton.me", "alias@pm.me"],
    })
    expect(user?.password).toHaveLength(22)
    expect(await bridge.user("user-1")).toEqual(user)
    await bridge.logout("user-1")
    expect((await bridge.user("user-1"))?.state).toBe("signed-out")
    await bridge.removeUser("user-1")
    expect(await bridge.users()).toEqual([])
  })

  it("exports the IMAP and SMTP certificate", async () => {
    const bridge = await connect()
    const directory = mkdtempSync(join(root, "tls-"))
    await bridge.exportTlsCertificates(directory)
    expect(readFileSync(join(directory, "cert.pem"), "utf8")).toBe(fake.certificate)
  })

  it("ends a second connection while the first one streams", async () => {
    await connect()
    const second = await connect().catch((error: unknown) => error)
    if (second instanceof Error) {
      expect(second.message).toMatch(/already streaming/)
    } else {
      expect(await (second as BridgeConnection).ended).toMatch(/already streaming/)
    }
  })

  it("leaves Bridge running when it closes, so Bridge does not quit", async () => {
    const bridge = await connect()
    await bridge.close()
    expect(fake.calls.map((call) => call.name)).toContain("StopEventStream")
    await until(() => !fake.admin.state().streaming)
    expect(await (await connect()).version()).toBe("3.27.2")
  })

  it("tells when the stream ends", async () => {
    const bridge = await connect()
    const ended = bridge.ended
    await fake.close()
    expect(await ended).toMatch(/Proton Mail Bridge/)
  })

  it("tells when Bridge has loaded its users, and the trouble Bridge reports", async () => {
    const events: BridgeEvent[] = []
    await connect(events)
    await until(() => events.some((event) => event.kind === "users-loaded"))
    fake.admin.addAccount({ id: "u1", username: "u", password: "p", addresses: ["u@proton.me"] })
    fake.admin.portError("imap")
    fake.admin.portError("smtp")
    fake.admin.forceUpdate("3.30.0")
    fake.admin.badEvent("u1", "the event stream is broken")
    await until(() => events.filter((event) => event.kind !== "other").length >= 5)
    expect(events.filter((event) => event.kind !== "other")).toEqual([
      { kind: "users-loaded" },
      { kind: "port-error", server: "imap" },
      { kind: "port-error", server: "smtp" },
      { kind: "update-forced", version: "3.30.0" },
      { kind: "user-bad-event", userId: "u1", message: "the event stream is broken" },
    ])
  })

  it("names other events and keychain trouble", async () => {
    const events: BridgeEvent[] = []
    await connect(events)
    fake.admin.noKeychain()
    await until(() => events.some((event) => event.kind === "no-keychain"))
  })
})
