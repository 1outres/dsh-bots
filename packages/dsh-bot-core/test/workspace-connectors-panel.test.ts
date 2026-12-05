import { describe, expect, it } from "vitest"
import type { SharedConnector } from "../src/contract"
import { createWorkspaceConnectorPanel } from "../src/host/workspace-connectors/panel"
import { createWorkspaceConnectorSurface } from "../src/host/workspace-connectors/surface"
import { workspaceSubject } from "../src/shared/connectors"
import { brokerSetup } from "./connectors-support"
import { connection, deskConnector, wikiConnector } from "./support/workspace-connectors"

const owner = { kind: "owner" }
const guest = { kind: "share" }

const notesConnector = (): SharedConnector => ({
  ...wikiConnector(),
  id: "notes",
  name: "Notes",
  settings: [
    {
      key: "mode",
      kind: "choice",
      label: { en: "Mode" },
      agent: { note: "How notes are read.", change: "free" },
      options: [
        { value: "a", label: { en: "A" } },
        { value: "b", label: { en: "B" } },
      ],
      default: "a",
    },
  ],
  events: {
    kinds: [{ kind: "notes.changed", label: { en: "Changed" } }],
    delivery: "queue",
    intervalMs: 60_000,
    poll: async () => ({ events: [], cursor: null }),
  },
})

async function panelSetup() {
  const setup = brokerSetup()
  setup.catalog.register(wikiConnector())
  setup.catalog.register(deskConnector())
  await setup.connectionStore.put(connection("conn-a", "ann"))
  const workspaces = [{ id: "w1", title: "Notes", path: "/src/notes" }]
  const workspaceListeners = new Set<() => void>()
  const surface = createWorkspaceConnectorSurface({
    catalog: setup.catalog,
    settings: setup.settings,
    permissions: setup.permissions,
    usableAccounts: (subject, connector) =>
      setup.accounts.usable(subject, connector).map((record) => record.id),
    workspaces: () => workspaces.map((workspace) => workspace.id),
    canWriteFiles: () => false,
    subscribeWrites: () => () => {},
    subscribeAccounts: (listener) => setup.connectionStore.subscribe(listener),
  })
  const panel = createWorkspaceConnectorPanel({
    surface,
    catalog: setup.catalog,
    settings: setup.settings,
    permissions: setup.permissions,
    accounts: setup.accounts,
    store: setup.connectionStore,
    workspaces: () => workspaces,
    onWorkspaces(listener) {
      workspaceListeners.add(listener)
      return () => workspaceListeners.delete(listener)
    },
  })
  return { ...setup, panel, workspaces, workspaceListeners }
}

describe("the Workspace connectors Remote panel", () => {
  it("shows only the connectors for Workspaces, off and without accounts at first", async () => {
    const s = await panelSetup()
    const snapshot = s.panel.snapshot(owner, "w1")
    expect(snapshot).toMatchObject({ workspaceId: "w1", title: "Notes", path: "/src/notes" })
    expect(snapshot.connectors.map((view) => view.connector.id)).toEqual(["wiki"])
    const [wiki] = snapshot.connectors
    expect(wiki).toMatchObject({
      enabled: false,
      values: {},
      accounts: [],
      problem: "assign an account in the Workspace's settings in dsh-bots",
    })
    expect(wiki?.connector.subjects).toEqual(["bot", "workspace"])
    expect(wiki?.permissions.map((entry) => [entry.tool, entry.effective])).toEqual([
      ["search", "allow"],
      ["edit", "ask"],
      ["purge", "disallow"],
      ["save", "allow"],
    ])
  })

  it("turns a connector on, grants an account and sets a permission per account", async () => {
    const s = await panelSetup()
    let changes = 0
    s.panel.subscribe(() => {
      changes += 1
    })
    expect(
      await s.panel.configure(owner, "w1", "wiki", { enabled: true, values: {} }),
    ).toMatchObject({ enabled: true })
    const granted = await s.panel.setGrant(owner, "w1", "conn-a", true)
    expect(granted.connectors[0]?.accounts.map((account) => account.connectionId)).toEqual([
      "conn-a",
    ])
    expect(granted.connectors[0]?.problem).toBeUndefined()
    const view = await s.panel.setPermission(owner, "w1", {
      connectorId: "wiki",
      tool: "edit",
      permission: "allow",
      connectionId: "conn-a",
    })
    expect(view.permissions.find((entry) => entry.tool === "edit")?.accounts).toEqual([
      { connectionId: "conn-a", override: "allow", effective: "allow" },
    ])
    expect(s.permissions.effective(workspaceSubject("w1"), "wiki", "edit", "conn-a")).toBe("allow")
    expect(changes).toBeGreaterThanOrEqual(3)
    await s.panel.setGrant(owner, "w1", "conn-a", false)
    expect(s.connectionStore.isAssigned(workspaceSubject("w1"), "conn-a")).toBe(false)
  })

  it("is for the owner only", async () => {
    const s = await panelSetup()
    const refusal = "only the owner of this DSH manages the connectors of Workspaces"
    expect(() => s.panel.snapshot(guest, "w1")).toThrow(refusal)
    expect(() => s.panel.snapshot(undefined, "w1")).toThrow(refusal)
    await expect(
      s.panel.configure(guest, "w1", "wiki", { enabled: true, values: {} }),
    ).rejects.toThrow(refusal)
    await expect(
      s.panel.setPermission(guest, "w1", {
        connectorId: "wiki",
        tool: "edit",
        permission: "allow",
      }),
    ).rejects.toThrow(refusal)
    await expect(s.panel.setGrant(guest, "w1", "conn-a", true)).rejects.toThrow(refusal)
    expect(s.workspaceSettings.rows.size).toBe(0)
    expect(s.workspaceConnectionGrants.rows.size).toBe(0)
  })

  it("refuses an unknown Workspace, connector, account or change", async () => {
    const s = await panelSetup()
    expect(() => s.panel.snapshot(owner, "w9")).toThrow('there is no Workspace "w9"')
    await expect(
      s.panel.configure(owner, "w9", "wiki", { enabled: true, values: {} }),
    ).rejects.toThrow('there is no Workspace "w9"')
    await expect(s.panel.setGrant(owner, "w9", "conn-a", true)).rejects.toThrow(
      'there is no Workspace "w9"',
    )
    await expect(
      s.panel.configure(owner, "w1", "desk", { enabled: true, values: {} }),
    ).rejects.toThrow("Desk cannot be used in Workspaces")
    await expect(
      s.panel.configure(owner, "w1", "nope", { enabled: true, values: {} }),
    ).rejects.toThrow('connector "nope" is not registered')
    await expect(
      s.panel.configure(owner, "w1", "wiki", { enabled: true, values: {}, events: "notify" }),
    ).rejects.toThrow("this connector reports no events")
    s.catalog.register(notesConnector())
    await expect(
      s.panel.configure(owner, "w1", "notes", {
        enabled: true,
        values: { mode: "a" },
        events: "off",
      }),
    ).rejects.toThrow("a Workspace gets no connector events, so its change has no events")
    await expect(
      s.panel.setPermission(owner, "w1", {
        connectorId: "wiki",
        tool: "edit",
        permission: "allow",
        connectionId: "conn-a",
      }),
    ).rejects.toThrow("that account is not assigned to this Workspace")
    await expect(s.panel.setPermission(owner, "w1", { connectorId: "wiki" })).rejects.toThrow(
      /^invalid permission change/,
    )
    await expect(s.panel.setGrant(owner, "w1", "conn-z", true)).rejects.toThrow(
      'no connection "conn-z"',
    )
    await expect(s.panel.setGrant(owner, "w1", "conn-a", "yes")).rejects.toThrow(
      "granted must be true or false",
    )
  })

  it("stores setting values that fit their fields and refuses those that do not", async () => {
    const s = await panelSetup()
    s.catalog.register(notesConnector())
    const view = await s.panel.configure(owner, "w1", "notes", {
      enabled: true,
      values: { mode: "b" },
    })
    expect(view.values).toEqual({ mode: "b" })
    await expect(
      s.panel.configure(owner, "w1", "notes", { enabled: true, values: { mode: "z" } }),
    ).rejects.toThrow("mode must be one of a, b")
    const notes = s.catalog.get("notes")
    if (notes === undefined) throw new Error("no notes")
    expect(s.settings.view(workspaceSubject("w1"), notes).values).toEqual({ mode: "b" })
  })

  it("tells its watchers when the Workspaces change", async () => {
    const s = await panelSetup()
    let changes = 0
    const off = s.panel.subscribe(() => {
      changes += 1
    })
    for (const listener of s.workspaceListeners) listener()
    expect(changes).toBe(1)
    off()
    expect(s.workspaceListeners.size).toBe(0)
  })

  it("names the connector tools that sessions of Workspaces can call, for the owner only", async () => {
    const s = await panelSetup()
    expect(s.panel.tools(owner)).toEqual({ tools: ["wiki_edit", "wiki_purge", "wiki_search"] })
    expect(() => s.panel.tools(guest)).toThrow(
      "only the owner of this DSH manages the connectors of Workspaces",
    )
    expect(() => s.panel.tools(undefined)).toThrow(
      "only the owner of this DSH manages the connectors of Workspaces",
    )
  })

  it("tells the watchers of the tool names when the catalog changes", async () => {
    const s = await panelSetup()
    let changes = 0
    const off = s.panel.subscribeTools(() => {
      changes += 1
    })
    const unregister = s.catalog.register(notesConnector())
    expect(changes).toBeGreaterThan(0)
    expect(s.panel.tools(owner).tools).toEqual([
      "notes_edit",
      "notes_purge",
      "notes_search",
      "wiki_edit",
      "wiki_purge",
      "wiki_search",
    ])
    off()
    const seen = changes
    unregister()
    expect(changes).toBe(seen)
  })
})
