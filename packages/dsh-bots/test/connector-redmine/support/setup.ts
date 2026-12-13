import type {
  BotConnectionProvider,
  BotConnector,
  BotConnectorEnvironment,
  ConnectorAction,
  ConnectorJson,
} from "@loutres/dsh-bot-core"
import { botSubject } from "@loutres/dsh-bot-core"
import { afterEach } from "vitest"
import { connectionsSetup, OWNER } from "../../../../dsh-bot-core/test/connections-support"
import { settle } from "../../../../dsh-bot-core/test/connectors-support"
import { connectedView } from "../../../../dsh-bot-core/test/credential-support"
import { redmineConnector } from "../../../src/connector-redmine/host/connector"
import { redmineProvider } from "../../../src/connector-redmine/host/provider"
import { BOT_KEY, createFakeRedmine, type FakeRedmine } from "./fake-redmine"

const opened: FakeRedmine[] = []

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

export async function redmineSetup(
  options: {
    readonly base?: string
    readonly maxUploadBytes?: number
    readonly maxDownloadBytes?: number
  } = {},
) {
  const fake = createFakeRedmine(options)
  await fake.listen()
  opened.push(fake)
  const environment = memoryEnvironment()
  const provider = redmineProvider()
  const connector = redmineConnector({
    maxUploadBytes: options.maxUploadBytes ?? 5_242_880,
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
  const attempt = (key = BOT_KEY, request: Record<string, unknown> = {}) =>
    setup.panel.connectCredential(OWNER, {
      provider: "redmine",
      services: ["redmine"],
      server: fake.url,
      values: { "api-key": key },
      plainHttp: true,
      subject: botSubject("b1"),
      ...request,
    })
  const connect = async (key = BOT_KEY, request: Record<string, unknown> = {}) =>
    connectedView(await attempt(key, request))
  const ready = async (key = BOT_KEY) => {
    const view = await connect(key)
    await setup.settings.configure(botSubject("b1"), connector as BotConnector<unknown, unknown>, {
      enabled: true,
      values: {},
    })
    await settle()
    return view
  }
  return { ...setup, fake, environment, provider, connector, attempt, connect, ready }
}

export type RedmineSetup = Awaited<ReturnType<typeof redmineSetup>>

export const call = (tool: string, args: Record<string, unknown>, account = "bot@example.com") => ({
  botId: "b1",
  sessionId: "main-1",
  caller: "main" as const,
  connectorId: "redmine",
  tool,
  args: { account, ...args } as never,
})

export const signal = () => new AbortController().signal

export function run(setup: RedmineSetup, tool: string, args: Record<string, unknown>) {
  return setup.broker.call(call(tool, args), signal())
}

export interface ToolResult {
  readonly text: string
  readonly data: ConnectorJson
}

export function fakeIssue(setup: RedmineSetup, id: number) {
  const issue = setup.fake.issues.get(id)
  if (issue === undefined) throw new Error(`no fake issue ${id}`)
  return issue
}

export function fakeProject(setup: RedmineSetup, id: number) {
  const project = setup.fake.projects.get(id)
  if (project === undefined) throw new Error(`no fake project ${id}`)
  return project
}

export function fakeTimeEntry(setup: RedmineSetup, id: number) {
  const entry = setup.fake.timeEntries.get(id)
  if (entry === undefined) throw new Error(`no fake time entry ${id}`)
  return entry
}

export function fakeWikiPage(setup: RedmineSetup, key: string) {
  const page = setup.fake.wikiPages.get(key)
  if (page === undefined) throw new Error(`no fake wiki page ${key}`)
  return page
}

export function outputOf(reply: { readonly text?: string; readonly data: unknown }): ToolResult {
  const text = reply.text ?? ""
  const marker = "\n\nResult:"
  const end = text.indexOf(marker)
  return {
    text: end === -1 ? text : text.slice(0, end),
    data: (reply.data as { readonly result: ConnectorJson }).result,
  }
}

export function actionResult(action: ConnectorAction): ToolResult {
  if (action.status.state !== "succeeded") {
    return {
      text: action.status.state === "failed" ? action.status.reason : "",
      data: null,
    }
  }
  return { text: action.status.text ?? "", data: action.status.result ?? null }
}

export async function ask(setup: RedmineSetup, tool: string, args: Record<string, unknown>) {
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

export async function approve(setup: RedmineSetup, actionId: string) {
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
