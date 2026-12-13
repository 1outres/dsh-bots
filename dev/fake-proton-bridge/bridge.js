import { randomBytes, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import * as grpc from "@grpc/grpc-js"
import * as loader from "@grpc/proto-loader"
import {
  createFakeMail,
  OTHER_CERTIFICATE,
  OTHER_KEY,
  TEST_CERTIFICATE,
  TEST_KEY,
} from "../fake-mail/index.js"

export const PROTO_PATH = new URL(
  "../../packages/dsh-bots/rows/connector-proton/proto/bridge.proto",
  import.meta.url,
).pathname

const LOADER_OPTIONS = {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
}

const writeAtomic = (path, text) => {
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, text, { mode: 0o644 })
  renameSync(temporary, path)
}

const decode = (bytes) =>
  Buffer.from(Buffer.from(bytes).toString("utf8"), "base64").toString("utf8")

const freshVault = () => ({
  generation: 0,
  settings: { autoUpdate: true, autostart: true, telemetryDisabled: false },
  keychain: "pass-app",
  accounts: [],
  users: [],
})

export async function createFakeBridge(options) {
  const settingsDirectory = join(options.config, "protonmail", "bridge-v3")
  const dataDirectory = join(options.data, "protonmail", "bridge-v3")
  mkdirSync(settingsDirectory, { recursive: true, mode: 0o700 })
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 })
  const vaultPath = join(dataDirectory, "fake-vault.json")
  const autostartDirectory = join(options.config, "autostart")
  const autostartPath = join(autostartDirectory, "Proton Mail Bridge.desktop")
  const vault = existsSync(vaultPath) ? JSON.parse(readFileSync(vaultPath, "utf8")) : freshVault()
  vault.generation += 1
  const save = () => writeAtomic(vaultPath, JSON.stringify(vault, null, 2))
  save()
  if (vault.settings.autostart) {
    mkdirSync(autostartDirectory, { recursive: true })
    writeFileSync(
      autostartPath,
      "[Desktop Entry]\nName=Proton Mail Bridge\nExec=bridge --no-window\n",
    )
  }
  const [certificate, key] =
    vault.generation % 2 === 1 ? [TEST_CERTIFICATE, TEST_KEY] : [OTHER_CERTIFICATE, OTHER_KEY]
  const mail = createFakeMail({ users: [], certificate, key, mode: "proton" })
  await mail.listen()
  const mailUsers = new Set()
  const toMail = (user) => {
    if (mailUsers.has(user.id)) return
    mailUsers.add(user.id)
    mail.store.addUser({
      username: user.addresses[0],
      password: user.password,
      addresses: user.addresses,
    })
  }
  for (const user of vault.users) toMail(user)

  const calls = []
  const sent = []
  const queue = []
  let stream
  const stopping = new WeakSet()
  const send = (event) => {
    sent.push(event)
    if (stream === undefined) queue.push(event)
    else stream.write(event)
  }
  const later = (work, ms) => setTimeout(work, ms)
  const loginEvent = (event) => later(() => send({ login: event }), options.answerMs ?? 5)
  const loginError = (type) => loginEvent({ error: { type, message: "" } })
  const accountOf = (username) =>
    vault.accounts.find(
      (account) =>
        account.username.toLowerCase() === username.toLowerCase() ||
        account.addresses.some((address) => address.toLowerCase() === username.toLowerCase()),
    )
  const userOf = (id) => vault.users.find((user) => user.id === id)
  let login
  let loaded = false
  const finishLoad = () => {
    loaded = true
    send({ app: { allUsersLoaded: {} } })
  }
  const holdLoad = () => {
    loaded = false
  }

  const syncing = new Set()
  const finishLater = new Set()
  const finishSync = (userId) => {
    if (!syncing.has(userId)) {
      finishLater.add(userId)
      return
    }
    syncing.delete(userId)
    send({ user: { syncFinishedEvent: { userID: userId } } })
  }
  const startSync = (userId, hold) => {
    syncing.add(userId)
    send({ user: { syncStartedEvent: { userID: userId } } })
    if (!hold || finishLater.delete(userId)) later(() => finishSync(userId), options.syncMs ?? 20)
  }

  const finish = (account) => {
    login = undefined
    const known = userOf(account.id)
    if (known !== undefined && known.state === "CONNECTED") {
      loginEvent({ alreadyLoggedIn: { userID: account.id, wasSignedOut: false } })
      return
    }
    if (known !== undefined) {
      known.state = "CONNECTED"
      save()
      loginEvent({ finished: { userID: account.id, wasSignedOut: true } })
    } else {
      const user = {
        id: account.id,
        username: account.username,
        addresses: account.addresses,
        password: randomBytes(16).toString("base64url").slice(0, 22),
        state: "CONNECTED",
      }
      vault.users.push(user)
      save()
      toMail(user)
      loginEvent({ finished: { userID: account.id, wasSignedOut: false } })
    }
    later(() => startSync(account.id, account.holdSync === true), (options.answerMs ?? 5) + 5)
  }

  const afterPassword = (account) => {
    if (account.totp !== undefined) {
      login = { account, stage: "tfa" }
      loginEvent(
        account.tfaOrFido === true
          ? { tfaOrFidoRequested: { username: account.username } }
          : { tfaRequested: { username: account.username } },
      )
    } else if (account.mailboxPassword !== undefined) {
      login = { account, stage: "mailbox" }
      loginEvent({ twoPasswordRequested: { username: account.username } })
    } else {
      finish(account)
    }
  }

  const grpcUser = (user) => ({
    id: user.id,
    username: user.username,
    avatarText: user.username.slice(0, 1).toUpperCase(),
    state: !loaded && user.state === "CONNECTED" ? "LOCKED" : user.state,
    splitMode: false,
    usedBytes: "0",
    totalBytes: "1000",
    password: Buffer.from(user.password),
    addresses: user.addresses,
  })

  let onQuit = () => {}
  let onRestart = () => {}

  const handlers = {
    GuiReady: () => ({ showSplashScreen: false }),
    Version: () => ({ value: options.version }),
    Quit: () => {
      later(() => onQuit(), 10)
      return {}
    },
    Restart: () => {
      later(() => onRestart(), 10)
      return {}
    },
    SetIsAutomaticUpdateOn: ({ value }) => {
      vault.settings.autoUpdate = value
      save()
      return {}
    },
    IsAutomaticUpdateOn: () => ({ value: vault.settings.autoUpdate }),
    SetIsAutostartOn: ({ value }) => {
      vault.settings.autostart = value
      save()
      if (!value) rmSync(autostartPath, { force: true })
      later(() => send({ app: { toggleAutostartFinished: {} } }), 5)
      return {}
    },
    IsAutostartOn: () => ({ value: vault.settings.autostart }),
    SetIsTelemetryDisabled: ({ value }) => {
      vault.settings.telemetryDisabled = value
      save()
      return {}
    },
    IsTelemetryDisabled: () => ({ value: vault.settings.telemetryDisabled }),
    CurrentKeychain: () => ({ value: vault.keychain }),
    Hostname: () => ({ value: "127.0.0.1" }),
    MailServerSettings: () => ({
      imapPort: mail.ports.imap,
      smtpPort: mail.ports.smtp,
      useSSLForImap: false,
      useSSLForSmtp: false,
    }),
    ExportTLSCertificates: ({ value }) => {
      writeFileSync(join(value, "cert.pem"), certificate)
      writeFileSync(join(value, "key.pem"), key)
      return {}
    },
    GetUserList: () => ({ users: vault.users.map(grpcUser) }),
    GetUser: ({ value }) => {
      const user = userOf(value)
      if (user === undefined)
        throw Object.assign(new Error("user not found"), { code: grpc.status.NOT_FOUND })
      return grpcUser(user)
    },
    LogoutUser: ({ value }) => {
      const user = userOf(value)
      if (user === undefined)
        throw Object.assign(new Error("user not found"), { code: grpc.status.NOT_FOUND })
      user.state = "SIGNED_OUT"
      save()
      later(() => send({ user: { userChanged: { userID: user.id } } }), 5)
      return {}
    },
    RemoveUser: ({ value }) => {
      const before = vault.users.length
      vault.users = vault.users.filter((user) => user.id !== value)
      if (vault.users.length === before) {
        throw Object.assign(new Error("user not found"), { code: grpc.status.NOT_FOUND })
      }
      save()
      later(() => send({ user: { userChanged: { userID: value } } }), 5)
      return {}
    },
    Login: ({ username, password, useHvDetails }) => {
      const account = accountOf(username)
      if (account?.silent === true) return {}
      if (account?.connectionError === true) {
        login = undefined
        loginError("CONNECTION_ERROR")
        return {}
      }
      if (account?.hvAgain === true && useHvDetails === true && login?.stage === "hv") {
        login = { account, stage: "hv-again" }
        loginEvent({
          hvRequested: {
            hvUrl: `https://verify.proton.me/?methods=captcha&token=again-${account.id}`,
          },
        })
        return {}
      }
      if (account?.hv === true && useHvDetails !== true) {
        login = { account, stage: "hv" }
        loginEvent({
          hvRequested: {
            hvUrl:
              account.hvUrl ?? `https://verify.proton.me/?methods=captcha&token=fake-${account.id}`,
          },
        })
        return {}
      }
      if (useHvDetails === true && account?.hvFails === true) {
        login = undefined
        loginError("HV_ERROR")
        return {}
      }
      if (account === undefined || account.password !== decode(password)) {
        login = undefined
        loginError("USERNAME_PASSWORD_ERROR")
        return {}
      }
      if (account.free === true) {
        login = undefined
        loginError("FREE_USER")
        return {}
      }
      if (account.fidoOnly === true) {
        login = { account, stage: "fido" }
        loginEvent({ fidoRequested: { username: account.username } })
        return {}
      }
      afterPassword(account)
      return {}
    },
    Login2FA: ({ password }) => {
      if (login?.stage !== "tfa" || login.account.tfaAbort === true) {
        loginError("TFA_ABORT")
        return {}
      }
      if (decode(password) !== login.account.totp) {
        loginError("TFA_ERROR")
        return {}
      }
      const { account } = login
      if (account.mailboxPassword !== undefined) {
        login = { account, stage: "mailbox" }
        loginEvent({ twoPasswordRequested: { username: account.username } })
      } else {
        finish(account)
      }
      return {}
    },
    Login2Passwords: ({ password }) => {
      if (login?.stage !== "mailbox") {
        loginError("TWO_PASSWORDS_ABORT")
        return {}
      }
      if (decode(password) !== login.account.mailboxPassword) {
        loginError("TWO_PASSWORDS_ERROR")
        return {}
      }
      finish(login.account)
      return {}
    },
    LoginAbort: () => {
      login = undefined
      return {}
    },
    StopEventStream: () => {
      if (stream !== undefined) {
        stopping.add(stream)
        stream.end()
      }
      stream = undefined
      return {}
    },
  }

  const definition = loader.loadSync(PROTO_PATH, LOADER_OPTIONS)
  const proto = grpc.loadPackageDefinition(definition).grpc
  const token = randomUUID()
  const authorized = (call) => call.metadata.get("server-token")[0] === token
  const implementation = {}
  for (const [name, handler] of Object.entries(handlers)) {
    implementation[name] = (call, callback) => {
      calls.push({ name, request: call.request })
      if (!authorized(call)) {
        callback({ code: grpc.status.UNAUTHENTICATED, details: "invalid server token" })
        return
      }
      try {
        callback(null, handler(call.request))
      } catch (error) {
        callback({ code: error.code ?? grpc.status.UNKNOWN, details: error.message })
      }
    }
  }
  implementation.RunEventStream = (call) => {
    calls.push({ name: "RunEventStream", request: call.request })
    if (!authorized(call)) {
      call.emit("error", { code: grpc.status.UNAUTHENTICATED, details: "invalid server token" })
      return
    }
    if (stream !== undefined) {
      call.emit("error", {
        code: grpc.status.ALREADY_EXISTS,
        details: "the service is already streaming",
      })
      return
    }
    stream = call
    call.on("cancelled", () => {
      if (stream === call) stream = undefined
      if (!stopping.has(call)) later(() => onQuit(), 10)
    })
    for (const event of queue.splice(0)) call.write(event)
  }
  const server = new grpc.Server()
  server.addService(proto.Bridge.service, implementation)
  const socketPath = join(options.tmp, `bridge${String(1000 + Math.floor(Math.random() * 9000))}`)
  await new Promise((resolve, reject) =>
    server.bindAsync(
      `unix://${socketPath}`,
      grpc.ServerCredentials.createSsl(
        null,
        [{ cert_chain: Buffer.from(certificate), private_key: Buffer.from(key) }],
        false,
      ),
      (error) => (error === null ? resolve() : reject(error)),
    ),
  )
  if (options.holdLoad !== true) later(finishLoad, options.loadMs ?? 5)
  const serverConfigPath = join(settingsDirectory, "grpcServerConfig.json")
  writeAtomic(
    serverConfigPath,
    JSON.stringify({ port: 0, cert: certificate, token, fileSocketPath: socketPath }),
  )

  const admin = {
    holdLoad,
    finishLoad,
    portError: (server) =>
      send({
        mailServerSettings: {
          error: {
            type: server === "imap" ? "IMAP_PORT_STARTUP_ERROR" : "SMTP_PORT_STARTUP_ERROR",
          },
        },
      }),
    forceUpdate: (version) => send({ update: { force: { version } } }),
    badEvent: (userId, message) =>
      send({ user: { userBadEvent: { userID: userId, errorMessage: message } } }),
    autostartFile: () => existsSync(autostartPath),
    addAccount(account) {
      vault.accounts = vault.accounts.filter((each) => each.id !== account.id)
      vault.accounts.push(account)
      save()
    },
    signOut(userId) {
      const user = userOf(userId)
      user.state = "SIGNED_OUT"
      save()
      send({ user: { userDisconnected: { username: user.username } } })
      send({ user: { userChanged: { userID: userId } } })
    },
    startSync: (userId) => startSync(userId, true),
    finishSync,
    deliverExternal: (address, raw, deliverOptions) =>
      mail.deliverExternal(address, raw, deliverOptions),
    deliverInternal: (address, raw, deliverOptions) =>
      mail.deliverInternal(address, raw, deliverOptions),
    noKeychain: () => send({ keychain: { hasNoKeychain: {} } }),
    setKeychain(name) {
      vault.keychain = name
      save()
    },
    setSetting(name, value) {
      vault.settings[name] = value
      save()
    },
    state: () => ({
      generation: vault.generation,
      settings: vault.settings,
      users: vault.users.map((user) => ({ id: user.id, state: user.state })),
      calls: calls.map((call) => call.name),
      submissions: mail.submissions.map((each) => ({
        from: each.from,
        recipients: each.recipients,
      })),
      streaming: stream !== undefined,
    }),
  }

  return {
    admin,
    certificate,
    token,
    socketPath,
    serverConfigPath,
    calls,
    sent,
    onQuit(listener) {
      onQuit = listener
    },
    onRestart(listener) {
      onRestart = listener
    },
    async close() {
      stream?.end()
      await new Promise((resolve) => server.tryShutdown(() => resolve()))
      server.forceShutdown()
      await mail.close()
    },
  }
}
