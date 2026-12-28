import {
  type AnyConnectorDefinition,
  connectorTools,
  defineConnector,
  type TargetKindHandle,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it, vi } from "vitest"
import { createBotTargetKind } from "../src/host/target/kind"
import { brokerSetup, settle } from "./approvals-support"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

function wiki(sessions?: Readonly<Record<string, string>>): AnyConnectorDefinition {
  const { tool } = connectorTools<unknown, undefined>()
  return defineConnector({
    id: "wiki",
    name: { en: "Wiki" },
    description: { en: "Wiki" },
    icon: { kind: "builtin", name: "book" },
    ...(sessions === undefined ? {} : { sessions }),
    tools: [
      tool({
        name: "edit",
        description: "Edit a page.",
        parameters: { page: { type: "string", required: true } },
        permission: { default: "ask" },
        ask: { waitMs: 1_000, ttlMs: 10_000 },
        preview: (args) => ({ title: `Edit ${args.page}?`, fields: [] }),
        execute: async (args) => ({ text: `edited ${args.page}` }),
      }),
    ],
  })
}

async function deferringBot(sessions?: Readonly<Record<string, string>>) {
  const platform = await connectorHubFixture()
  platform.hub.registerConnector(wiki(sessions))
  let handle: TargetKindHandle | undefined
  const setup = brokerSetup({
    platform: {
      handle: () => {
        if (handle === undefined) throw new Error("the target kind is not registered yet")
        return handle
      },
      readiness: platform.hub.readiness,
      callerKind: () => "main",
    },
  })
  const kind = platform.hub.registerTargetKind(
    createBotTargetKind({
      targets: {
        list: () => [{ ...bot, title: "Bot" }],
        subscribe: () => () => {},
      },
      capabilities: () => ({
        keys: [],
        open: () => {
          throw new Error("no capability")
        },
      }),
      environmentState: () => ({ ready: true, generation: "g1" }),
      admit: () => ({ admitted: true }),
      escalate: (request) => request.permission,
      broker: setup.broker,
    }),
  )
  handle = kind
  const added = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "wiki" } },
    scope: { kind: "target", target: bot },
    base: { accounts: [], settings: {}, permissions: {} },
  })
  if (!added.ok) throw new Error(`the test could not add the wiki entry: ${added.refusal.kind}`)
  return { platform, setup, kind }
}

describe("the deferred approval broker of the bot target", () => {
  it("keeps an asked call in the ledger and runs it after the user approves", async () => {
    const { platform, setup, kind } = await deferringBot()
    try {
      const pending = kind.surface(bot).call({
        sessionId: "main-1",
        sessionClass: "main",
        toolName: "wiki_edit",
        args: { page: "Home" },
        signal: new AbortController().signal,
      })
      await settle()
      const [action] = setup.ledger.list("b1")
      if (action === undefined) throw new Error("the call was not kept in the ledger")
      expect(action.status.state).toBe("pending")
      expect(action.preview.title).toBe("Edit Home?")
      await setup.broker.recordDecision({
        botId: "b1",
        actionId: action.id,
        decision: "approve",
        origin: { kind: "web" },
      })
      const outcome = await pending
      expect(outcome).toMatchObject({
        kind: "result",
        result: { text: expect.stringContaining("edited Home") },
      })
      await vi.waitFor(() => {
        const current = setup.ledger.get(action.id)
        if (current?.status.state !== "succeeded") throw new Error("the call has not finished")
        return current
      })
    } finally {
      await platform.dispose()
    }
  })

  it("runs a new approval from the Main for a connector that asks for bot sessions", async () => {
    const { platform, setup, kind } = await deferringBot({ bot: "bot" })
    try {
      const pending = kind.surface(bot).call({
        sessionId: "main-1",
        sessionClass: "main",
        toolName: "wiki_edit",
        args: { page: "Home" },
        signal: new AbortController().signal,
      })
      await settle()
      const [action] = setup.ledger.list("b1")
      if (action === undefined) throw new Error("the call was not kept in the ledger")
      await setup.broker.recordDecision({
        botId: "b1",
        actionId: action.id,
        decision: "approve",
        origin: { kind: "web" },
      })
      const outcome = await pending
      expect(outcome).toMatchObject({
        kind: "result",
        result: { text: expect.stringContaining("edited Home") },
      })
      await vi.waitFor(() => {
        const current = setup.ledger.get(action.id)
        if (current?.status.state !== "succeeded") throw new Error("the call has not finished")
        return current
      })
    } finally {
      await platform.dispose()
    }
  })
})
