import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach } from "vitest"
import type {
  BotConnectionProvider,
  BotConnector,
  BotCredentialConnectionProvider,
  CredentialCheck,
  CredentialHttp,
  CredentialOpened,
  CredentialResponse,
  CredentialVerification,
} from "../src/contract"
import { connectorTools } from "../src/contract"
import type { OAuthFetch } from "../src/host/connections/oauth"
import type { ConnectionView, CredentialConnectResult } from "../src/shared/connections"
import { botSubject } from "../src/shared/connectors"
import { connectionsSetup, OWNER } from "./connections-support"

export interface FakeUser {
  readonly team: string
  readonly id: string
  readonly name: string
  readonly email?: string
}

export interface SeenRequest {
  readonly method: string
  readonly path: string
  readonly query: string
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly body: string
}

export interface Hold {
  readonly reached: Promise<void>
  open(): void
}

function hold(): Hold & { wait(): Promise<void> } {
  let reach = () => {}
  let release = () => {}
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    reached,
    open: release,
    async wait() {
      reach()
      await opened
    },
  }
}

const servers: { close(): Promise<void> }[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const bodyOf = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
  })

const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json" })
  response.end(JSON.stringify(value))
}

export async function fakeKeyServer(options: { readonly base?: string } = {}) {
  const base = options.base ?? ""
  const keys = new Map<string, FakeUser>()
  const seen: SeenRequest[] = []
  const holds = new Map<string, ReturnType<typeof hold>>()
  const pending = new Set<ServerResponse>()
  let refusing = false
  let url = ""
  const server = createServer((request, response) => {
    void (async () => {
      const target = new URL(request.url ?? "/", "http://fake.test")
      const body = await bodyOf(request)
      seen.push({
        method: request.method ?? "",
        path: target.pathname,
        query: target.search,
        headers: request.headers,
        body,
      })
      if (!target.pathname.startsWith(`${base}/`)) {
        json(response, 404, { ok: false, error: "not_found" })
        return
      }
      const path = target.pathname.slice(base.length)
      const waiting = holds.get(path)
      if (waiting !== undefined) {
        holds.delete(path)
        await waiting.wait()
      }
      const bearer = request.headers.authorization?.replace(/^Bearer /, "")
      const user = refusing || bearer === undefined ? undefined : keys.get(bearer)
      switch (path) {
        case "/api/auth.info":
        case "/api/documents.list":
          if (user === undefined) {
            json(response, 401, { ok: false, error: "authentication_required" })
            return
          }
          json(response, 200, {
            ok: true,
            data:
              path === "/api/auth.info"
                ? {
                    user: { id: user.id, name: user.name, email: user.email },
                    team: { id: user.team },
                  }
                : [{ title: "Doc" }],
          })
          return
        case "/api/forbidden":
          json(response, 403, { ok: false, error: "authorization_error" })
          return
        case "/moved":
          response.writeHead(302, { location: `${url}/api/auth.info` })
          response.end()
          return
        case "/big":
          response.writeHead(200, { "content-type": "text/plain" })
          response.end("a".repeat(1000))
          return
        case "/echo":
          json(response, 200, { query: target.search, headers: request.headers, body })
          return
        case "/slow":
          pending.add(response)
          return
        default:
          json(response, 404, { ok: false, error: "not_found" })
      }
    })()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  url = `http://127.0.0.1:${port}${base}`
  servers.push({
    close: () =>
      new Promise<void>((resolve) => {
        for (const response of pending) response.destroy()
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  })
  return {
    url,
    port,
    seen,
    keys,
    hold(path: string): Hold {
      const created = hold()
      holds.set(path, created)
      return created
    },
    refuse(on: boolean) {
      refusing = on
    },
    authorizations: () => seen.map((request) => request.headers.authorization),
  }
}

export type FakeKeyServer = Awaited<ReturnType<typeof fakeKeyServer>>

export interface NotesAccess {
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly http: CredentialHttp
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

export const NOTES_FIELDS: BotCredentialConnectionProvider<NotesAccess>["fields"] = [
  {
    key: "api-key",
    kind: "secret",
    label: { en: "API key", ja: "API キー" },
    pattern: "^key-[a-z0-9]+$",
    maxLength: 40,
  },
  {
    key: "workspace",
    kind: "text",
    label: { en: "Workspace", ja: "ワークスペース" },
    help: { en: "Leave it empty for the default." },
    required: false,
    maxLength: 20,
  },
]

export function fakeNotesProvider() {
  const log: string[] = []
  let verifying: ((check: CredentialCheck) => Promise<CredentialVerification>) | undefined
  const askAuthInfo = (http: CredentialHttp, signal: AbortSignal): Promise<CredentialResponse> =>
    http.request({
      method: "POST",
      path: "/api/auth.info",
      body: { kind: "json", value: {} },
      maxResponseBytes: 65_536,
      timeoutMs: 5_000,
      signal,
    })
  const provider: BotCredentialConnectionProvider<NotesAccess> = {
    kind: "credential",
    id: "notes",
    name: "Notes",
    guide: "https://notes.example/guide",
    server: {
      kind: "asked",
      label: { en: "Notes URL", ja: "Notes の URL" },
      example: "https://notes.example.com",
    },
    fields: NOTES_FIELDS,
    http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [401] },
    async verify(check, signal) {
      log.push(`verify ${check.server} ${JSON.stringify(check.parameters)}`)
      if (verifying !== undefined) return verifying(check)
      const answer = await askAuthInfo(check.http, signal)
      if (answer.status === 401) {
        return {
          ok: false,
          reason: { en: "Notes refused the key", ja: "Notes がキーを断りました" },
        }
      }
      const { data } = JSON.parse(decode(answer.body)) as {
        data: { user: { id: string; name: string; email?: string }; team: { id: string } }
      }
      return {
        ok: true,
        account: {
          subject: `${data.team.id}:${data.user.id}`,
          displayName: data.user.name,
          ...(data.user.email === undefined ? {} : { email: data.user.email }),
        },
        label: data.user.name,
      }
    },
    open(opened: CredentialOpened) {
      log.push(`open ${opened.info.id} ${opened.server}`)
      return { server: opened.server, parameters: opened.parameters, http: opened.http }
    },
  }
  return {
    provider: provider as BotConnectionProvider,
    log,
    answerVerify(next: ((check: CredentialCheck) => Promise<CredentialVerification>) | undefined) {
      verifying = next
    },
  }
}

const tools = connectorTools<NotesAccess>()

export function notesConnector(log: string[]) {
  let gate: ReturnType<typeof hold> | undefined
  let kept: CredentialHttp | undefined
  const connector: BotConnector<undefined, NotesAccess> = {
    id: "notes",
    name: "Notes",
    subjects: ["bot"],
    sessions: "main",
    connections: { kind: "credential", provider: "notes" },
    tools: [
      tools.tool({
        name: "list",
        description: "List the documents.",
        parameters: { path: { type: "string" } },
        permission: "allow",
        preview: () => ({ title: "List the documents?", fields: [] }),
        async execute(args, run) {
          const access = run.connection?.access
          if (access === undefined) throw new Error("no connection")
          kept = access.http
          if (gate !== undefined) {
            const waiting = gate
            gate = undefined
            await waiting.wait()
          }
          const answer = await access.http.request({
            method: "POST",
            path: args.path ?? "/api/documents.list",
            body: { kind: "json", value: {} },
            maxResponseBytes: 65_536,
            timeoutMs: 5_000,
            signal: run.signal,
          })
          log.push(`list ${answer.status} at ${access.server}`)
          return { data: { status: answer.status } }
        },
      }),
    ],
  }
  return {
    connector: connector as BotConnector<unknown, unknown>,
    holdList(): Hold {
      gate = hold()
      return gate
    },
    kept: () => kept,
  }
}

const noFetch: OAuthFetch = async () => {
  throw new Error("no OAuth here")
}

export const ANN: FakeUser = { team: "t1", id: "u1", name: "Ann", email: "ann@notes.test" }

export async function credentialSetup() {
  const notes = fakeNotesProvider()
  const lists: string[] = []
  const tool = notesConnector(lists)
  const setup = connectionsSetup({
    providers: [notes.provider],
    connectors: [tool.connector],
    fetch: noFetch,
  })
  const server = await fakeKeyServer({ base: "/wiki" })
  server.keys.set("key-ann1", ANN)
  const attempt = (request: Record<string, unknown> = {}) =>
    setup.panel.connectCredential(OWNER, {
      provider: "notes",
      services: ["notes"],
      server: server.url,
      values: { "api-key": "key-ann1" },
      plainHttp: true,
      subject: botSubject("b1"),
      ...request,
    })
  const connect = async (request: Record<string, unknown> = {}) =>
    connectedView(await attempt(request))
  return { ...setup, notes, lists, tool, server, attempt, connect }
}

export function connectedView(result: CredentialConnectResult): ConnectionView {
  if (!result.connected) throw new Error(`not connected: ${result.reason.en}`)
  return result.view
}

export const listCall = (args: Record<string, string> = {}) => ({
  botId: "b1",
  sessionId: "main-1",
  caller: "main" as const,
  connectorId: "notes",
  tool: "list",
  args: { account: "Ann (127.0.0.1)", ...args },
})

export { OWNER }
