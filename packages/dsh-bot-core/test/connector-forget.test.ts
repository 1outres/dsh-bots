import { describe, expect, it } from "vitest"
import { createConnectorsBackend } from "../src/host/connectors/backend"
import { createConnectorPanel } from "../src/host/connectors/panel"
import { createConnectorToolSurface } from "../src/host/connectors/tools"
import type { ConnectorAction } from "../src/shared/connectors"
import { botSubject } from "../src/shared/connectors"
import { brokerSetup, call, settle } from "./connectors-support"

const otherSettings = {
  botId: "b1",
  connectorId: "other",
  enabled: true,
  values: {},
  events: "off" as const,
  updatedAt: 1,
}

const otherPermission = {
  botId: "b1",
  connectorId: "other",
  tool: "echo",
  permission: "allow" as const,
  updatedAt: 1,
}

const finished: ConnectorAction = {
  id: "act-done",
  botId: "b1",
  connectorId: "mail",
  tool: "echo",
  args: {},
  preview: { title: "Echo?", fields: [] },
  sessionId: "main-1",
  createdAt: 1,
  expiresAt: 2,
  status: {
    state: "rejected",
    decision: { decision: "reject", origin: { kind: "web" }, at: 1 },
  },
}

async function forgetSetup() {
  const setup = brokerSetup()
  setup.catalog.register(setup.connector)
  await setup.settings.configure(botSubject("b1"), setup.connector, {
    enabled: true,
    values: {},
  })
  setup.workspaceSettings.rows.set("w1:mail", {
    workspaceId: "w1",
    connectorId: "mail",
    enabled: true,
    values: {},
    updatedAt: 1,
  })
  await setup.permissions.set(botSubject("b1"), {
    connectorId: "mail",
    tool: "echo",
    permission: "ask",
  })
  setup.workspacePermissions.rows.set("w1:mail:send", {
    workspaceId: "w1",
    connectorId: "mail",
    tool: "send",
    permission: "disallow",
    updatedAt: 1,
  })
  setup.settingsRecords.rows.set("b1:other", otherSettings)
  setup.records.rows.set("b1:other:echo", otherPermission)
  await setup.ledger.create(finished)
  const pending = setup.broker.call(
    call("send", { to: "a", body: "b" }),
    new AbortController().signal,
  )
  await setup.clock.advance(1_000)
  expect((await pending).data).toMatchObject({ status: "awaiting-approval" })
  await settle()
  const exists = (botId: string) => setup.bots.has(botId)
  const backend = createConnectorsBackend({
    ...setup,
    surface: createConnectorToolSurface(setup),
    panel: createConnectorPanel({ ...setup, exists }),
    exists,
    caller: () => ({ kind: "main", sessionId: "main-1" }),
  })
  return { setup, backend }
}

describe("forgetting a connector", () => {
  it("removes the settings, the permissions and the pending actions of that connector", async () => {
    const { setup, backend } = await forgetSetup()
    expect(setup.ledger.all().map((action) => action.id)).toContain("act-1")
    await backend.forget("mail")
    expect([...setup.settingsRecords.rows.keys()]).toEqual(["b1:other"])
    expect([...setup.workspaceSettings.rows.keys()]).toEqual([])
    expect([...setup.records.rows.keys()]).toEqual(["b1:other:echo"])
    expect([...setup.workspacePermissions.rows.keys()]).toEqual([])
    expect(setup.ledger.all().map((action) => action.id)).toEqual(["act-done"])
    expect([...setup.actions.rows.keys()]).toEqual(["act-done"])
  })

  it("leaves another connector's records alone and tells its listeners", async () => {
    const { setup, backend } = await forgetSetup()
    const seen: string[] = []
    const off = setup.settings.subscribe((subject, connectorId) => {
      seen.push(`${subject.kind}:${connectorId}`)
    })
    await backend.forget("mail")
    off()
    expect(seen).toEqual(expect.arrayContaining(["bot:mail", "workspace:mail"]))
    expect(seen).not.toContain("bot:other")
    expect(setup.settingsRecords.rows.get("b1:other")).toBeTruthy()
  })
})
