import {
  type ConnectionView,
  connectorTools,
  defineConnector,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { connectorStatusOf } from "../src/host/prompt/connector-status"
import { createBotTargetKind } from "../src/host/target/kind"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

const connection = (
  id: string,
  label: string,
  status: ConnectionView["status"],
  email?: string,
): ConnectionView => ({
  id,
  provider: "mail-provider",
  method: "secret",
  services: ["mail"],
  label,
  account: { subject: id, ...(email === undefined ? {} : { email }) },
  status,
  createdAt: 1,
  authorizedAt: 1,
})

async function setup() {
  const platform = await connectorHubFixture()
  platform.hub.registerTargetKind(
    createBotTargetKind({
      targets: { list: () => [{ ...bot, title: "Bot" }], subscribe: () => () => {} },
      capabilities: () => ({
        keys: [],
        open: () => {
          throw new Error("no capability")
        },
      }),
      environmentState: () => ({ ready: true, generation: "g1" }),
      admit: () => ({ admitted: true }),
      escalate: (request) => request.permission,
      broker: { submit: async () => ({ kind: "refused", reason: "not asked" }) },
    }),
  )
  const { tool } = connectorTools<unknown, undefined>()
  for (const [id, name] of [
    ["mail", { en: "Mail", ja: "メール" }],
    ["notes", { en: "Notes" }],
  ] as const) {
    platform.hub.registerConnector(
      defineConnector({
        id,
        name,
        description: { en: id },
        icon: { kind: "builtin", name: "tool" },
        tools: [
          tool({
            name: "look",
            description: "Look.",
            parameters: {},
            permission: { default: "allow" },
            preview: () => ({ title: "Look", fields: [] }),
            execute: async () => ({ text: "ok" }),
          }),
        ],
      }),
    )
  }
  const mail = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "mail" } },
    scope: { kind: "global" },
    base: { accounts: ["c1", "c2", "c3"], settings: {}, permissions: {} },
    initially: { bot: true },
  })
  const notes = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "notes" } },
    scope: { kind: "global" },
    base: { accounts: [], settings: {}, permissions: {} },
    initially: { bot: false },
  })
  if (!mail.ok || !notes.ok) throw new Error("could not add the entries")
  const connections = [
    connection("c1", "Work", "active", "w@example.com"),
    connection("c2", "Old", "needs-reauth"),
    connection("c3", "Home", "active"),
    connection("c4", "Other", "active"),
  ]
  return { platform, connections }
}

describe("connectorStatusOf", () => {
  it("names the bot's switched-on connectors from their resolved names with their usable accounts", async () => {
    const { platform, connections } = await setup()
    try {
      const status = connectorStatusOf(
        {
          entries: platform.hub.entries,
          readiness: { readiness: () => ({ state: "ready", since: 5 }) },
          accounts: { connections: () => connections },
        },
        "b1",
      )
      expect(status).toEqual([
        {
          name: "Mail",
          readiness: { state: "ready", since: 5 },
          accounts: ["w@example.com", "Home"],
        },
      ])
    } finally {
      await platform.dispose()
    }
  })
})
