import type {
  BotConnector,
  BotManagedConnectionProvider,
  SenderUnknown,
} from "@loutres/dsh-bot-core"
import { botSubject } from "@loutres/dsh-bot-core"
import { connectionsSetup, OWNER } from "../../../../dsh-bot-core/test/connections-support"
import { settle } from "../../../../dsh-bot-core/test/connectors-support"
import type { MailAccount, MailboxAccess } from "../../../src/mail/access/mailbox"
import { mailEvents } from "../../../src/mail/events/poll"
import { protonSender } from "../../../src/mail/senders/proton"
import { mailSenders } from "../../../src/mail/senders/recipients"
import { createSentDrafts } from "../../../src/mail/state/sent-drafts"
import { createSentMessages } from "../../../src/mail/state/sent-messages"
import type { ServerErrorText } from "../../../src/mail/tools/context"
import type { FolderPolicy } from "../../../src/mail/tools/policy"
import { mailTools } from "../../../src/mail/tools/tools"
import { memoryEnvironment } from "./environment"
import { BOT } from "./fake-mail"

export const FOLDERS: FolderPolicy = {
  inbox: "INBOX",
  sent: "Sent",
  drafts: "Drafts",
  trash: "Trash",
  spam: "Spam",
  archive: "Archive",
  allMail: "All Mail",
  labelPrefix: "Labels/",
  folderPrefix: "Folders/",
  stableIdHeader: "X-Pm-Internal-Id",
  selfReference: { kind: "stable-id", domain: "protonmail.internalid" },
  sentCopy: "server-saves",
}

export const SERVICE = { id: "protonmail", name: "Proton Mail" }
export const NOW = Date.UTC(2026, 10, 30, 3, 0, 0)

const noFetch: Parameters<typeof connectionsSetup>[0]["fetch"] = async () => {
  throw new Error("no OAuth here")
}

function provider(access: () => MailAccount): BotManagedConnectionProvider<MailAccount> {
  return {
    kind: "managed",
    id: "fake-mail",
    name: "Fake Mail",
    readiness: { read: () => ({ state: "ready" }), subscribe: () => () => {} },
    signIn: {
      async begin() {
        return {
          first: {
            kind: "form",
            id: "signin",
            fields: [{ key: "username", kind: "email", required: true }],
          },
          async submit(_stepId, answer) {
            const username = answer.text.username ?? ""
            return { kind: "done", account: { subject: username, email: username }, reference: {} }
          },
          async end() {},
        }
      },
    },
    accounts: { read: () => ({ kind: "active" }), subscribe: () => () => {} },
    async open() {
      return { ok: true, access: access(), release: async () => {} }
    },
    async remove() {
      return { removed: true }
    },
  }
}

export function mailSetup(
  mailbox: MailboxAccess,
  folders: FolderPolicy = FOLDERS,
  addresses: readonly string[] = BOT.addresses,
  describeServerError: ServerErrorText = (error) => error.message,
) {
  const account: MailAccount = { mailbox, addresses }
  let ids = 0
  const sent = createSentMessages({ now: () => NOW, keepMs: 60 * 60_000, limit: 100 })
  const sentDrafts = createSentDrafts({ now: () => NOW, keepMs: 60 * 60_000, limit: 100 })
  const options = {
    service: SERVICE,
    folders,
    describeServerError,
    sender: protonSender,
    senderVerification: { en: "Mail whose sender the test service could not verify" },
    sent,
    sentDrafts,
    now: () => NOW,
    newId: () => `id${++ids}`,
  }
  const connector: BotConnector<undefined, MailAccount> = {
    id: SERVICE.id,
    name: SERVICE.name,
    subjects: ["bot"],
    sessions: "main",
    connections: { kind: "managed", provider: "fake-mail" },
    tools: mailTools<MailAccount>(options),
    events: mailEvents<MailAccount>(options),
    senders: mailSenders<MailAccount>(options),
  }
  const environment = memoryEnvironment()
  const setup = connectionsSetup({
    providers: [provider(() => account)],
    connectors: [connector as BotConnector<unknown, unknown>],
    fetch: noFetch,
    environment,
  })
  return { ...setup, environment, connector, account, sent }
}

export type MailSetup = ReturnType<typeof mailSetup>

export async function signIn(setup: MailSetup, unknown: SenderUnknown = "allow") {
  const begun = await setup.panel.begin(OWNER, {
    provider: "fake-mail",
    services: [SERVICE.id],
    subject: botSubject("b1"),
  })
  await setup.panel.submit(OWNER, begun.id, "signin", { values: { username: BOT.username } })
  const connection = setup.connectionStore.list()[0]
  if (connection === undefined) throw new Error("the sign-in made no connection")
  await setup.senderPolicies.setUnknown(connection.id, unknown)
  await setup.settings.configure(
    botSubject("b1"),
    setup.connector as BotConnector<unknown, unknown>,
    {
      enabled: true,
      values: {},
      events: "queue",
    },
  )
  await settle()
  return connection
}

export const call = (tool: string, args: Record<string, unknown>) => ({
  botId: "b1",
  sessionId: "main-1",
  caller: "main" as const,
  connectorId: SERVICE.id,
  tool,
  args: { account: BOT.username, ...args } as never,
})

export const signal = () => new AbortController().signal

export async function run(setup: MailSetup, tool: string, args: Record<string, unknown> = {}) {
  return setup.broker.call(call(tool, args), signal())
}

export async function ask(setup: MailSetup, tool: string, args: Record<string, unknown>) {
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
  if (action === undefined) throw new Error(`${tool} made no action`)
  return action
}

export async function approve(setup: MailSetup, actionId: string) {
  await setup.broker.recordDecision({
    botId: "b1",
    actionId,
    decision: "approve",
    origin: { kind: "web" },
  })
  for (let i = 0; i < 100; i += 1) {
    await settle()
    const state = setup.ledger.get(actionId)?.status.state
    if (state !== "approved" && state !== "executing") break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return setup.ledger.get(actionId)
}

export async function decide(setup: MailSetup, tool: string, args: Record<string, unknown>) {
  const action = await ask(setup, tool, args)
  return { action, done: await approve(setup, action.id) }
}

export function fieldsOf(action: {
  readonly preview: { readonly fields: readonly { label: string; value: string }[] }
}) {
  return Object.fromEntries(action.preview.fields.map((field) => [field.label, field.value]))
}

export function resultOf<T>(reply: { readonly data?: unknown }): T {
  return (reply.data as { result: T }).result
}
