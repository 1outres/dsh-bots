import { botConnectorTools, connectorTools } from "../../src/connector-contract"
import type { BotOnlyConnector, SharedConnector } from "../../src/contract"
import type { ConnectionRecord } from "../../src/host/connections/domain"

export const connection = (id: string, user: string): ConnectionRecord => ({
  id,
  provider: "acme",
  services: ["wiki"],
  label: `${user}@acme.test`,
  account: { subject: user, email: `${user}@acme.test` },
  authority: {
    kind: "oauth",
    issuer: "https://oauth.acme.test/token",
    grantedScopes: ["wiki"],
  },
  status: "active",
  createdAt: 1,
  authorizedAt: 1,
})

export interface WikiCall {
  readonly tool: string
  readonly subject: string
  readonly account: string | undefined
  readonly workspace: string
  readonly trigger: "call" | "approval"
  readonly actionId?: string
  readonly snapshot: unknown
}

export function wikiConnector(calls: WikiCall[] = []): SharedConnector {
  const { tool } = connectorTools()
  const record =
    (name: string) =>
    async (_args: unknown, run: Parameters<SharedConnector["tools"][number]["execute"]>[1]) => {
      const { trigger } = run
      calls.push({
        tool: name,
        subject: `${run.subject.kind}:${run.subject.id}`,
        account: run.connection?.info.account.email,
        workspace: run.files.workspace,
        trigger: trigger.kind,
        ...(trigger.kind === "approval" ? { actionId: trigger.actionId } : {}),
        snapshot: trigger.kind === "approval" ? trigger.snapshot : undefined,
      })
      return { text: `${name} ran` }
    }
  return {
    id: "wiki",
    name: "Wiki",
    subjects: ["bot", "workspace"],
    sessions: "main",
    connections: { kind: "oauth", provider: "acme", scopes: ["wiki"] },
    tools: [
      tool({
        name: "search",
        description: "Search the wiki.",
        parameters: { query: { type: "string", required: true } },
        permission: "allow",
        preview: (args) => ({ title: `Search ${args.query}?`, fields: [] }),
        execute: record("search"),
      }),
      tool({
        name: "edit",
        description: "Edit a page.",
        parameters: { page: { type: "string", required: true } },
        permission: "ask",
        async snapshot(args) {
          return { page: args.page, revision: 7 }
        },
        preview: (args, snapshot) => ({
          title: `Edit ${args.page} at revision ${(snapshot as { revision: number }).revision}?`,
          fields: [],
        }),
        async recheck(args, run) {
          const shown = run.trigger.kind === "approval" ? run.trigger.snapshot : undefined
          if ((shown as { revision?: unknown } | undefined)?.revision !== 7) {
            return { proceed: false, reason: "the page shown to the user is not the page to edit" }
          }
          return args.page === "gone"
            ? { proceed: false, reason: "the page is gone" }
            : { proceed: true }
        },
        execute: record("edit"),
      }),
      tool({
        name: "purge",
        description: "Delete every page.",
        parameters: {},
        permission: "disallow",
        preview: () => ({ title: "Delete every page?", fields: [] }),
        execute: record("purge"),
      }),
      tool({
        name: "save",
        description: "Save a page as a file.",
        parameters: { page: { type: "string", required: true } },
        permission: "allow",
        files: "write",
        preview: (args) => ({ title: `Save ${args.page}?`, fields: [] }),
        async execute(args, run) {
          await record("save")(args, run)
          const write = run.files.writeFile
          if (write === undefined) throw new Error("this session cannot save files")
          await write("saved.txt", new Uint8Array([1, 2, 3]))
          return { text: "save ran" }
        },
      }),
    ],
  }
}

export function deskConnector(): BotOnlyConnector {
  const { tool } = botConnectorTools()
  return {
    id: "desk",
    name: "Desk",
    subjects: ["bot"],
    sessions: "bot",
    tools: [
      tool({
        name: "look",
        description: "Look at the screen.",
        parameters: {},
        permission: "allow",
        preview: () => ({ title: "Look?", fields: [] }),
        execute: async () => ({ text: "looked" }),
      }),
    ],
  }
}

export function plainConnector(calls: string[] = []): SharedConnector {
  const { tool } = connectorTools()
  return {
    id: "plain",
    name: "Plain",
    subjects: ["bot", "workspace"],
    sessions: "main",
    tools: [
      tool({
        name: "read",
        description: "Read a page.",
        parameters: { page: { type: "string", required: true } },
        permission: "allow",
        preview: (args) => ({ title: `Read ${args.page}?`, fields: [] }),
        async execute(args) {
          calls.push(`read ${String(args.page)}`)
          return { text: "plain ran" }
        },
      }),
      tool({
        name: "write",
        description: "Write a page.",
        parameters: { page: { type: "string", required: true } },
        permission: "ask",
        preview: (args) => ({ title: `Write ${args.page}?`, fields: [] }),
        async execute(args) {
          calls.push(`write ${String(args.page)}`)
          return { text: "plain wrote" }
        },
      }),
    ],
  }
}
