import { X509Certificate } from "node:crypto"
import {
  ChannelCredentials,
  type Client,
  type ClientReadableStream,
  loadPackageDefinition,
  Metadata,
  type ServiceError,
  status,
} from "@grpc/grpc-js"
import { loadSync } from "@grpc/proto-loader"
import {
  BridgeCallError,
  type BridgeCalls,
  type BridgeConnection,
  type BridgeEvent,
  type BridgeLoginEvent,
  type BridgeServerConfig,
  type BridgeUser,
  type BridgeUserState,
  type LoginErrorKind,
} from "./api"

export interface ConnectOptions {
  readonly config: BridgeServerConfig
  readonly protoPath: string
  readonly now: () => number
  onEvent(event: BridgeEvent): void
  readonly callTimeoutMs?: number
  readonly readyTimeoutMs?: number
}

const CLIENT_PLATFORM = "dsh-bots"
const CALL_TIMEOUT_MS = 30_000
const READY_TIMEOUT_MS = 15_000

type Unary = (
  request: unknown,
  metadata: Metadata,
  options: { deadline: number },
  callback: (error: ServiceError | null, response: unknown) => void,
) => void

type BridgeClient = Client & {
  readonly [method: string]: unknown
  RunEventStream(request: unknown, metadata: Metadata): ClientReadableStream<unknown>
}

type BridgeClientClass = new (
  address: string,
  security: ChannelCredentials,
  options: object,
) => BridgeClient

const services = new Map<string, BridgeClientClass>()

function serviceOf(protoPath: string): BridgeClientClass {
  const known = services.get(protoPath)
  if (known !== undefined) return known
  const definition = loadSync(protoPath, {
    keepCase: true,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
  })
  const loaded = loadPackageDefinition(definition) as {
    readonly grpc?: { readonly Bridge?: BridgeClientClass }
  }
  const service = loaded.grpc?.Bridge
  if (service === undefined) throw new Error("bridge.proto has no grpc.Bridge service")
  services.set(protoPath, service)
  return service
}

type Raw = Readonly<Record<string, unknown>>

const record = (value: unknown): Raw =>
  typeof value === "object" && value !== null ? (value as Raw) : {}
const string = (value: unknown): string => (typeof value === "string" ? value : "")

const LOGIN_ERRORS: Readonly<Record<string, LoginErrorKind>> = {
  USERNAME_PASSWORD_ERROR: "username-password",
  FREE_USER: "free-user",
  CONNECTION_ERROR: "connection",
  TFA_ERROR: "tfa",
  TFA_ABORT: "tfa-abort",
  TWO_PASSWORDS_ERROR: "two-passwords",
  TWO_PASSWORDS_ABORT: "two-passwords-abort",
  HV_ERROR: "hv",
  FIDO_PIN_INVALID: "fido",
  FIDO_PIN_BLOCKED: "fido",
  FIDO_ERROR: "fido",
}

function loginEventOf(login: Raw): BridgeLoginEvent | undefined {
  const name = string(login.event)
  const body = record(login[name])
  switch (name) {
    case "error": {
      const type = string(body.type)
      const error = LOGIN_ERRORS[type]
      return error === undefined
        ? { kind: "error", error: "unknown", message: type }
        : { kind: "error", error, message: string(body.message) }
    }
    case "hvRequested":
      return { kind: "hv-requested", url: string(body.hvUrl) }
    case "tfaRequested":
      return { kind: "tfa-requested" }
    case "tfaOrFidoRequested":
      return { kind: "tfa-or-fido-requested" }
    case "twoPasswordRequested":
      return { kind: "two-passwords-requested" }
    case "fidoRequested":
    case "loginFidoTouchRequested":
    case "loginFidoPinRequired":
      return { kind: "fido-requested" }
    case "finished":
      return {
        kind: "finished",
        userId: string(body.userID),
        wasSignedOut: body.wasSignedOut === true,
      }
    case "alreadyLoggedIn":
      return { kind: "already-logged-in", userId: string(body.userID) }
    default:
      return undefined
  }
}

export function eventOf(raw: unknown): BridgeEvent {
  const event = record(raw)
  const group = string(event.event)
  const inner = record(event[group])
  const name = string(inner.event)
  const body = record(inner[name])
  if (group === "login") {
    const login = loginEventOf(inner)
    return login === undefined ? { kind: "other", name: `login.${name}` } : { kind: "login", login }
  }
  if (group === "user") {
    switch (name) {
      case "userChanged":
        return { kind: "user-changed", userId: string(body.userID) }
      case "userDisconnected":
        return { kind: "user-disconnected", username: string(body.username) }
      case "syncStartedEvent":
        return { kind: "sync-started", userId: string(body.userID) }
      case "syncFinishedEvent":
        return { kind: "sync-finished", userId: string(body.userID) }
      case "userBadEvent":
        return {
          kind: "user-bad-event",
          userId: string(body.userID),
          message: string(body.errorMessage),
        }
    }
  }
  if (group === "app" && name === "allUsersLoaded") return { kind: "users-loaded" }
  if (group === "mailServerSettings" && name === "error") {
    const type = string(body.type)
    if (type === "IMAP_PORT_STARTUP_ERROR") return { kind: "port-error", server: "imap" }
    if (type === "SMTP_PORT_STARTUP_ERROR") return { kind: "port-error", server: "smtp" }
  }
  if (group === "update" && name === "force") {
    return { kind: "update-forced", version: string(body.version) }
  }
  if (group === "update" && name === "error" && string(body.type) === "UPDATE_FORCE_ERROR") {
    return { kind: "update-forced", version: "" }
  }
  if (group === "keychain" && name === "hasNoKeychain") return { kind: "no-keychain" }
  return { kind: "other", name: `${group}.${name}` }
}

const STATES: Readonly<Record<string, BridgeUserState>> = {
  SIGNED_OUT: "signed-out",
  LOCKED: "locked",
  CONNECTED: "connected",
}

function userOf(raw: unknown): BridgeUser {
  const user = record(raw)
  const password = user.password
  return {
    id: string(user.id),
    username: string(user.username),
    state: STATES[string(user.state)] ?? "locked",
    addresses: Array.isArray(user.addresses) ? user.addresses.map(string) : [],
    password: passwordOf(password),
  }
}

function passwordOf(password: unknown): string {
  if (!(password instanceof Uint8Array) || password.length === 0) {
    throw new BridgeCallError("other", "Proton Mail Bridge gave a user without its Bridge password")
  }
  return new TextDecoder().decode(password)
}

function callError(error: ServiceError): BridgeCallError {
  switch (error.code) {
    case status.NOT_FOUND:
      return new BridgeCallError("not-found", error.details)
    case status.UNAUTHENTICATED:
      return new BridgeCallError("token", "Proton Mail Bridge refused the token")
    case status.UNAVAILABLE:
    case status.DEADLINE_EXCEEDED:
      return new BridgeCallError(
        "unavailable",
        `Proton Mail Bridge did not answer: ${error.details}`,
      )
    default:
      return new BridgeCallError(
        "other",
        `Proton Mail Bridge answered with an error: ${error.details}`,
      )
  }
}

function pinned(certificate: string) {
  const expected = new X509Certificate(certificate).raw
  return (_host: string, peer: { readonly raw?: Uint8Array }) =>
    peer.raw !== undefined && Buffer.compare(Buffer.from(peer.raw), expected) === 0
      ? undefined
      : new Error("the certificate of Proton Mail Bridge is not the pinned one")
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function connectBridge(options: ConnectOptions): Promise<BridgeConnection> {
  const { config, now } = options
  const Bridge = serviceOf(options.protoPath)
  const security = ChannelCredentials.createSsl(Buffer.from(config.certificate), null, null, {
    checkServerIdentity: pinned(config.certificate),
  })
  const client = new Bridge(`unix://${config.socketPath}`, security, {
    "grpc.default_authority": "localhost",
  })
  const metadata = () => {
    const each = new Metadata()
    each.set("server-token", config.token)
    return each
  }
  const timeout = options.callTimeoutMs ?? CALL_TIMEOUT_MS
  const call = (method: string, request: unknown = {}): Promise<Raw> =>
    new Promise((resolve, reject) => {
      const unary = client[method] as Unary
      unary.call(client, request, metadata(), { deadline: now() + timeout }, (error, response) => {
        if (error !== null) reject(callError(error))
        else resolve(record(response))
      })
    })
  const value = async (method: string) => (await call(method)).value
  const flag = async (method: string) => (await value(method)) === true
  const nothing = async (method: string, request?: unknown) => {
    await call(method, request)
  }

  try {
    await new Promise<void>((resolve, reject) =>
      client.waitForReady(now() + (options.readyTimeoutMs ?? READY_TIMEOUT_MS), (error) =>
        error === undefined || error === null ? resolve() : reject(error),
      ),
    )
  } catch (error) {
    client.close()
    throw new Error(`could not reach Proton Mail Bridge: ${messageOf(error)}`)
  }

  let finish: (reason: string) => void = () => {}
  const ended = new Promise<string>((resolve) => {
    finish = resolve
  })
  let closed = false
  const stream = client.RunEventStream({ ClientPlatform: CLIENT_PLATFORM }, metadata())
  stream.on("data", (raw: unknown) => {
    if (!closed) options.onEvent(eventOf(raw))
  })
  stream.on("error", (error: ServiceError) => {
    finish(
      error.code === status.CANCELLED && closed
        ? "the connection to Proton Mail Bridge was closed"
        : `the event stream of Proton Mail Bridge ended: ${error.details}`,
    )
  })
  stream.on("end", () => finish("the event stream of Proton Mail Bridge ended"))

  const close = async () => {
    if (closed) return
    closed = true
    await call("StopEventStream").catch(() => {})
    stream.cancel()
    client.close()
  }

  try {
    await call("Version")
  } catch (error) {
    await close()
    throw error
  }

  const calls: BridgeCalls = {
    guiReady: () => nothing("GuiReady"),
    version: async () => string(await value("Version")),
    quit: () => nothing("Quit"),
    setAutomaticUpdate: (on) => nothing("SetIsAutomaticUpdateOn", { value: on }),
    automaticUpdate: () => flag("IsAutomaticUpdateOn"),
    setAutostart: (on) => nothing("SetIsAutostartOn", { value: on }),
    autostart: () => flag("IsAutostartOn"),
    setTelemetryDisabled: (disabled) => nothing("SetIsTelemetryDisabled", { value: disabled }),
    telemetryDisabled: () => flag("IsTelemetryDisabled"),
    currentKeychain: async () => string(await value("CurrentKeychain")),
    login: (request) =>
      nothing("Login", {
        username: request.username,
        password: request.password,
        ...(request.useHvDetails === true ? { useHvDetails: true } : {}),
      }),
    login2fa: (request) =>
      nothing("Login2FA", { username: request.username, password: request.code }),
    login2Passwords: (request) =>
      nothing("Login2Passwords", { username: request.username, password: request.password }),
    loginAbort: (username) => nothing("LoginAbort", { username }),
    users: async () => {
      const list = (await call("GetUserList")).users
      return Array.isArray(list) ? list.map(userOf) : []
    },
    user: async (id) => {
      try {
        return userOf(await call("GetUser", { value: id }))
      } catch (error) {
        if (error instanceof BridgeCallError && error.problem === "not-found") return undefined
        throw error
      }
    },
    logout: (id) => nothing("LogoutUser", { value: id }),
    removeUser: (id) => nothing("RemoveUser", { value: id }),
    mailServerSettings: async () => {
      const settings = await call("MailServerSettings")
      return {
        imapPort: Number(settings.imapPort),
        smtpPort: Number(settings.smtpPort),
        imapTls: settings.useSSLForImap === true ? "implicit" : "starttls",
        smtpTls: settings.useSSLForSmtp === true ? "implicit" : "starttls",
      }
    },
    exportTlsCertificates: (directory) => nothing("ExportTLSCertificates", { value: directory }),
  }
  return { ...calls, ended, close }
}
