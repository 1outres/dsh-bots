import { describe, expect, it } from "vitest"
import { connectorTools } from "../src/connector-contract"
import {
  type ClientRecord,
  CONNECTIONS_DOMAIN,
  type GrantRecord,
  type RemovalRecord,
  type StoredConnectionRecord,
  type WorkspaceConnectionGrantRecord,
} from "../src/host/connections/domain"
import { openConnectionStore } from "../src/host/connections/store"
import { createConnectorCatalog } from "../src/host/connectors/catalog"
import {
  CONNECTORS_DOMAIN,
  type PermissionRecord,
  type SettingsRecord,
  type WorkspacePermissionRecord,
  type WorkspaceSettingsRecord,
} from "../src/host/connectors/domain"
import { createConnectorPermissions } from "../src/host/connectors/permissions"
import { createConnectorSettings } from "../src/host/connectors/settings"
import type { BotTable } from "../src/host/registry"
import { createStorageLifetime } from "../src/host/storage/lifetime"
import {
  botSubject,
  type ConnectorSubject,
  subjectId,
  workspaceSubject,
} from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import { memoryFacility } from "./support/storage-facility"
import { connection, deskConnector, wikiConnector } from "./support/workspace-connectors"

const w1 = workspaceSubject("w1")
const w2 = workspaceSubject("w2")
const b1 = botSubject("b1")

const setup = () => {
  const s = brokerSetup()
  s.catalog.register(wikiConnector())
  s.catalog.register(deskConnector())
  return s
}

const wiki = (s: ReturnType<typeof setup>) => {
  const found = s.catalog.get("wiki")
  if (found === undefined) throw new Error("no wiki")
  return found
}

describe("Workspace connector settings", () => {
  it("are off for every Workspace until the owner turns a connector on there", async () => {
    const s = setup()
    const seen: string[] = []
    s.settings.subscribe((subject, connectorId) =>
      seen.push(`${subject.kind}:${subjectId(subject)}:${connectorId}`),
    )
    expect(s.settings.enabled(w1, "wiki")).toBe(false)
    await s.settings.configure(w1, wiki(s), { enabled: true, values: {} })
    expect(s.settings.enabled(w1, "wiki")).toBe(true)
    expect(s.settings.enabled(w2, "wiki")).toBe(false)
    expect(s.settings.enabled(b1, "wiki")).toBe(false)
    expect(s.settings.view(w1, wiki(s))).toEqual({ enabled: true, values: {} })
    expect([...s.workspaceSettings.rows.keys()]).toEqual(["w1:wiki"])
    expect(s.settingsRecords.rows.size).toBe(0)
    expect(seen).toEqual(["workspace:w1:wiki"])
  })

  it("refuse a connector that is only for bots, and events", async () => {
    const s = setup()
    const desk = s.catalog.get("desk")
    if (desk === undefined) throw new Error("no desk")
    await expect(s.settings.configure(w1, desk, { enabled: true, values: {} })).rejects.toThrow(
      "Desk cannot be used in Workspaces",
    )
    await expect(
      s.settings.configure(w1, wiki(s), { enabled: true, values: {}, events: "notify" }),
    ).rejects.toThrow("a Workspace gets no connector events, so its change has no events")
    expect(s.workspaceSettings.rows.size).toBe(0)
    expect(s.settings.enabled(w1, "desk")).toBe(false)
  })

  it("keep a connector only for Workspaces away from bots", async () => {
    const s = setup()
    s.catalog.register({ ...wikiConnector(), id: "notes", name: "Notes", subjects: ["workspace"] })
    const notes = s.catalog.get("notes")
    if (notes === undefined) throw new Error("no notes")
    await expect(s.settings.configure(b1, notes, { enabled: true, values: {} })).rejects.toThrow(
      "Notes cannot be used by bots",
    )
    await expect(s.settings.configure(b1, notes, { enabled: false, values: {} })).rejects.toThrow(
      "Notes cannot be used by bots",
    )
    await expect(
      s.permissions.set(b1, { connectorId: "notes", tool: "edit", permission: "allow" }),
    ).rejects.toThrow("Notes cannot be used by bots")
    expect(s.settings.enabled(b1, "notes")).toBe(false)
    expect(s.permissions.effective(b1, "notes", "search")).toBeUndefined()
    expect(s.permissions.list(b1).some((entry) => entry.connectorId === "notes")).toBe(false)
    await s.settings.configure(w1, notes, { enabled: true, values: {} })
    expect(s.settings.enabled(w1, "notes")).toBe(true)
  })

  it("forget only the Workspaces and bots that are gone", async () => {
    const s = setup()
    await s.settings.configure(w1, wiki(s), { enabled: true, values: {} })
    await s.settings.configure(w2, wiki(s), { enabled: true, values: {} })
    await s.settings.configure(b1, wiki(s), { enabled: true, values: {} })
    await s.settings.purge(
      (subject) => !(subject.kind === "workspace" && subject.workspaceId === "w2"),
    )
    expect([...s.workspaceSettings.rows.keys()]).toEqual(["w1:wiki"])
    expect([...s.settingsRecords.rows.keys()]).toEqual(["b1:wiki"])
  })
})

describe("Workspace connector permissions", () => {
  it("resolve the account's, then the tool's, then the connector's default", async () => {
    const s = setup()
    expect(s.permissions.effective(w1, "wiki", "search", "conn-a")).toBe("allow")
    await s.permissions.set(w1, { connectorId: "wiki", tool: "search", permission: "ask" })
    expect(s.permissions.effective(w1, "wiki", "search", "conn-a")).toBe("ask")
    await s.permissions.set(w1, {
      connectorId: "wiki",
      tool: "search",
      permission: "disallow",
      connectionId: "conn-a",
    })
    expect(s.permissions.effective(w1, "wiki", "search", "conn-a")).toBe("disallow")
    expect(s.permissions.effective(w1, "wiki", "search", "conn-b")).toBe("ask")
    expect(s.permissions.effective(w2, "wiki", "search", "conn-a")).toBe("allow")
    expect(s.permissions.effective(b1, "wiki", "search", "conn-a")).toBe("allow")
    expect([...s.workspacePermissions.rows.keys()].sort()).toEqual([
      "w1:wiki:search",
      "w1:wiki:search:conn-a",
    ])
    expect(s.records.rows.size).toBe(0)
  })

  it("use a tool's default for the subject that asks for it", async () => {
    const s = setup()
    const { tool } = connectorTools()
    s.catalog.register({
      ...wikiConnector(),
      id: "mirror",
      name: "Mirror",
      tools: [
        tool({
          name: "upload",
          description: "Upload a file.",
          parameters: {},
          permission: { bot: "allow", workspace: "ask" },
          preview: () => ({ title: "Upload?", fields: [] }),
          execute: async () => ({ text: "uploaded" }),
        }),
      ],
    })
    expect(s.permissions.effective(b1, "mirror", "upload")).toBe("allow")
    expect(s.permissions.effective(w1, "mirror", "upload")).toBe("ask")
    expect(s.permissions.list(b1).find((entry) => entry.connectorId === "mirror")?.default).toBe(
      "allow",
    )
    expect(s.permissions.list(w1).find((entry) => entry.connectorId === "mirror")?.default).toBe(
      "ask",
    )
  })

  it("list only the tools of connectors for Workspaces, and refuse the others", async () => {
    const s = setup()
    expect(new Set(s.permissions.list(w1).map((entry) => entry.connectorId))).toEqual(
      new Set(["wiki"]),
    )
    expect(s.permissions.effective(w1, "desk", "look")).toBeUndefined()
    await expect(
      s.permissions.set(w1, { connectorId: "desk", tool: "look", permission: "allow" }),
    ).rejects.toThrow("Desk cannot be used in Workspaces")
  })

  it("forget a removed Workspace and the accounts no longer granted to one", async () => {
    const s = setup()
    const changed: string[] = []
    s.permissions.subscribe((subject) => changed.push(subjectId(subject)))
    for (const subject of [w1, w2] as ConnectorSubject[]) {
      await s.permissions.set(subject, { connectorId: "wiki", tool: "edit", permission: "allow" })
      await s.permissions.set(subject, {
        connectorId: "wiki",
        tool: "edit",
        permission: "allow",
        connectionId: "conn-a",
      })
    }
    changed.length = 0
    await s.permissions.purge(
      (subject) => subjectId(subject) !== "w2",
      (subject, connectionId) => !(subjectId(subject) === "w1" && connectionId === "conn-a"),
    )
    expect([...s.workspacePermissions.rows.keys()]).toEqual(["w1:wiki:edit"])
    expect(changed).toEqual(["w1", "w2"])
  })
})

describe("Workspace account grants", () => {
  it("give one account to bots and Workspaces apart, and drop both when it is removed", async () => {
    const s = setup()
    await s.connectionStore.put(connection("conn-a", "ann"))
    await s.connectionStore.put(connection("conn-b", "bob"))
    await s.connectionStore.assign(w1, "conn-a", true)
    await s.connectionStore.assign(b1, "conn-a", true)
    await s.connectionStore.assign(w2, "conn-b", true)
    expect(s.connectionStore.assigned(w1).map((record) => record.id)).toEqual(["conn-a"])
    expect(s.connectionStore.isAssigned(w1, "conn-b")).toBe(false)
    expect(s.connectionStore.botsOf("conn-a")).toEqual(["b1"])
    expect(s.accounts.usable(w1, wiki(s)).map((record) => record.id)).toEqual(["conn-a"])
    await s.connectionStore.remove("conn-a")
    expect(s.connectionStore.isAssigned(w1, "conn-a")).toBe(false)
    expect(s.connectionStore.isAssigned(b1, "conn-a")).toBe(false)
    expect([...s.workspaceConnectionGrants.rows.keys()]).toEqual(["w2:conn-b"])
    await s.connectionStore.purgeGrants((subject) => subjectId(subject) !== "w2")
    expect(s.workspaceConnectionGrants.rows.size).toBe(0)
  })

  it("name the Workspace in what the accounts say", async () => {
    const s = setup()
    expect(s.accounts.problem(w1, wiki(s))).toBe(
      "assign an account in the Workspace's settings in dsh-bots",
    )
    expect(s.accounts.resolve(w1, wiki(s), "ann@acme.test")).toEqual({
      ok: false,
      reason:
        "this Workspace has no Wiki account; the user assigns one in the Workspace's settings in dsh-bots",
    })
    await s.connectionStore.put(connection("conn-a", "ann"))
    await s.connectionStore.assign(w1, "conn-a", true)
    expect(s.accounts.resolve(w1, wiki(s), "ANN@acme.test")).toMatchObject({ ok: true })
    expect(s.accounts.resolve(w2, wiki(s), "ann@acme.test")).toMatchObject({ ok: false })
    expect(s.accounts.list(w1, wiki(s)).text).toBe(
      'Wiki accounts of this Workspace (pass one as "account"):\n- ann@acme.test',
    )
  })
})

interface ConnectorsDomain {
  table(name: "settings"): BotTable<SettingsRecord>
  table(name: "permissions"): BotTable<PermissionRecord>
  table(name: "workspace_settings"): BotTable<WorkspaceSettingsRecord>
  table(name: "workspace_permissions"): BotTable<WorkspacePermissionRecord>
  close(): Promise<void>
}

interface ConnectionsDomain {
  table(name: "connections"): BotTable<StoredConnectionRecord>
  table(name: "grants"): BotTable<GrantRecord>
  table(name: "clients"): BotTable<ClientRecord>
  table(name: "removals"): BotTable<RemovalRecord>
  table(name: "workspace_grants"): BotTable<WorkspaceConnectionGrantRecord>
  close(): Promise<void>
}

const withoutWorkspaces = <D extends { readonly tables: object }>(domain: D) => ({
  ...domain,
  tables: Object.fromEntries(
    Object.entries(domain.tables).filter(([name]) => !name.startsWith("workspace_")),
  ),
})

describe("Workspace tables on DSH's storage domain", () => {
  it("open what the version before Workspaces stored, with the bots' records kept", async () => {
    const memory = memoryFacility()
    const before = createStorageLifetime()
    const old = await before.open(() =>
      memory.open<ConnectorsDomain>(withoutWorkspaces(CONNECTORS_DOMAIN)),
    )
    await old.table("settings").put("b1:wiki", {
      botId: "b1",
      connectorId: "wiki",
      enabled: true,
      values: {},
      events: "off",
      updatedAt: 1,
    })
    const oldConnections = await before.open(() =>
      memory.open<ConnectionsDomain>(withoutWorkspaces(CONNECTIONS_DOMAIN)),
    )
    await oldConnections.table("connections").put("conn-a", connection("conn-a", "ann"))
    await oldConnections
      .table("grants")
      .put("b1:conn-a", { botId: "b1", connectionId: "conn-a", assignedAt: 1 })
    await before.close()
    const lifetime = createStorageLifetime()
    const domain = await lifetime.open(() => memory.open<ConnectorsDomain>(CONNECTORS_DOMAIN))
    const connections = await lifetime.open(() =>
      memory.open<ConnectionsDomain>(CONNECTIONS_DOMAIN),
    )
    const catalog = createConnectorCatalog()
    catalog.register(wikiConnector())
    const settings = createConnectorSettings({
      records: domain.table("settings"),
      workspaceSettings: domain.table("workspace_settings"),
      catalog,
      queue: lifetime.queue(),
      spec: () => undefined,
      now: () => 2,
    })
    const permissions = createConnectorPermissions({
      queue: lifetime.queue(),
      records: domain.table("permissions"),
      workspacePermissions: domain.table("workspace_permissions"),
      catalog,
      now: () => 2,
    })
    const store = await openConnectionStore({
      queue: lifetime.queue(),
      connections: connections.table("connections"),
      grants: connections.table("grants"),
      workspaceConnectionGrants: connections.table("workspace_grants"),
      clients: connections.table("clients"),
      pendingRemovals: connections.table("removals"),
      now: () => 2,
    })
    expect(settings.enabled(b1, "wiki")).toBe(true)
    expect(settings.enabled(w1, "wiki")).toBe(false)
    expect(store.isAssigned(b1, "conn-a")).toBe(true)
    const connector = catalog.get("wiki")
    if (connector === undefined) throw new Error("no wiki")
    await settings.configure(w1, connector, { enabled: true, values: {} })
    await permissions.set(w1, { connectorId: "wiki", tool: "edit", permission: "allow" })
    await store.assign(w1, "conn-a", true)
    expect(memory.records("dsh_bot_connectors", "workspace_settings")).toEqual({
      "w1:wiki": {
        workspaceId: "w1",
        connectorId: "wiki",
        enabled: true,
        values: {},
        updatedAt: 2,
      },
    })
    expect(Object.keys(memory.records("dsh_bot_connectors", "workspace_permissions"))).toEqual([
      "w1:wiki:edit",
    ])
    expect(memory.records("dsh_bot_connections", "workspace_grants")).toEqual({
      "w1:conn-a": { workspaceId: "w1", connectionId: "conn-a", assignedAt: 2 },
    })
    await lifetime.close()
  })
})
