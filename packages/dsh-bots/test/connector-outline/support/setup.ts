import type {
  BotConnectionProvider,
  BotConnector,
  BotConnectorEnvironment,
  ConnectorAction,
} from "@loutres/dsh-bot-core"
import { botSubject } from "@loutres/dsh-bot-core"
import { afterEach } from "vitest"
import { connectionsSetup, OWNER } from "../../../../dsh-bot-core/test/connections-support"
import { settle } from "../../../../dsh-bot-core/test/connectors-support"
import { connectedView } from "../../../../dsh-bot-core/test/credential-support"
import { outlineConnector } from "../../../src/connector-outline/host/connector"
import type { DownloadFetch } from "../../../src/connector-outline/host/outline/downloads"
import type { UploadFetch } from "../../../src/connector-outline/host/outline/uploads"
import { outlineProvider } from "../../../src/connector-outline/host/provider"
import {
  ANN_KEY,
  createFakeOutline,
  type FakeOutline,
  type FakeStorage,
  type FakeVersion,
} from "./fake-outline"

const opened: FakeOutline[] = []

afterEach(async () => {
  for (const fake of opened.splice(0)) await fake.close()
})

export function memoryEnvironment(): BotConnectorEnvironment & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    workspace: "/home/bot/workspace",
    exec: () => Promise.reject(new Error("no exec here")),
    spawn: () => Promise.reject(new Error("no spawn here")),
    async readFile(path, options) {
      const data = files.get(path)
      if (data === undefined) throw new Error(`no such file ${path}`)
      if (data.byteLength > options.maxBytes) {
        throw new Error(`${path} is larger than ${options.maxBytes} bytes`)
      }
      return data
    },
    async writeFile(path, data) {
      files.set(path, data)
    },
  }
}

export interface SentFetch {
  readonly url: string
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
}

export async function outlineSetup(
  options: {
    readonly storage?: FakeStorage
    readonly version?: FakeVersion
    readonly maxUploadBytes?: number
    readonly maxDownloadBytes?: number
  } = {},
) {
  const fake = createFakeOutline({
    ...(options.storage === undefined ? {} : { storage: options.storage }),
    ...(options.version === undefined ? {} : { version: options.version }),
  })
  await fake.listen()
  opened.push(fake)
  const environment = memoryEnvironment()
  const fetches: SentFetch[] = []
  const record = (
    url: string,
    init: { readonly method: string; readonly headers: Readonly<Record<string, string>> },
  ) => {
    fetches.push({ url, method: init.method, headers: init.headers })
  }
  const fetchUpload: UploadFetch = (url, init) => {
    record(url, init)
    return fetch(url, init)
  }
  const fetchDownload: DownloadFetch = (url, init) => {
    record(url, init)
    return fetch(url, init)
  }
  const provider = outlineProvider({
    fetchUpload,
    fetchDownload,
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const connector = outlineConnector({
    maxUploadBytes: options.maxUploadBytes ?? 1_000_000,
    maxDownloadBytes: options.maxDownloadBytes ?? 20 * 1024 * 1024,
  })
  const setup = connectionsSetup({
    providers: [provider as BotConnectionProvider],
    connectors: [connector as BotConnector<unknown, unknown>],
    fetch: async () => {
      throw new Error("no OAuth here")
    },
    environment,
  })
  const attempt = (key = ANN_KEY, request: Record<string, unknown> = {}) =>
    setup.panel.connectCredential(OWNER, {
      provider: "outline",
      services: ["outline"],
      server: fake.url,
      values: { "api-key": key },
      plainHttp: true,
      subject: botSubject("b1"),
      ...request,
    })
  const connect = async (key = ANN_KEY, request: Record<string, unknown> = {}) =>
    connectedView(await attempt(key, request))
  const ready = async (key = ANN_KEY) => {
    const view = await connect(key)
    await setup.settings.configure(botSubject("b1"), connector as BotConnector<unknown, unknown>, {
      enabled: true,
      values: {},
    })
    await settle()
    return view
  }
  return { ...setup, fake, environment, fetches, provider, connector, attempt, connect, ready }
}

export type OutlineSetup = Awaited<ReturnType<typeof outlineSetup>>

export const call = (tool: string, args: Record<string, unknown>, account = "ann@example.com") => ({
  botId: "b1",
  sessionId: "main-1",
  caller: "main" as const,
  connectorId: "outline",
  tool,
  args: { account, ...args } as never,
})

export const signal = () => new AbortController().signal

export function run(setup: OutlineSetup, tool: string, args: Record<string, unknown>) {
  return setup.broker.call(call(tool, args), signal())
}

export async function ask(setup: OutlineSetup, tool: string, args: Record<string, unknown>) {
  const before = setup.ledger.list("b1").length
  const pending = setup.broker.call(call(tool, args), signal())
  let failure: unknown
  pending.catch((error: unknown) => {
    failure = error
  })
  for (
    let i = 0;
    i < 200 && setup.ledger.list("b1").length === before && failure === undefined;
    i += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  await setup.clock.advance(11 * 60_000)
  await pending
  const action = setup.ledger.list("b1").at(-1)
  if (action === undefined || setup.ledger.list("b1").length === before) {
    throw new Error("the call made no action")
  }
  return action
}

export const fieldsOf = (action: {
  readonly preview: {
    readonly fields: readonly { readonly label: string; readonly value: string }[]
  }
}) => Object.fromEntries(action.preview.fields.map((field) => [field.label, field.value]))

export async function approve(setup: OutlineSetup, actionId: string) {
  await setup.broker.recordDecision({
    botId: "b1",
    actionId,
    decision: "approve",
    origin: { kind: "web" },
  })
  for (let i = 0; i < 50; i += 1) {
    await settle()
    const state = setup.ledger.get(actionId)?.status.state
    if (state !== "approved" && state !== "executing") break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const action = setup.ledger.get(actionId)
  if (action === undefined) throw new Error(`no action ${actionId}`)
  return action
}

export const failureOf = (action: ConnectorAction) =>
  action.status.state === "failed" ? action.status.reason : undefined

export { OWNER }
