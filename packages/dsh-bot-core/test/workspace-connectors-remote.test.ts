import { Context } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { WorkspaceConnectorsRemoteService } from "../src/host/remote"
import { createWorkspaceConnectorPanel } from "../src/host/workspace-connectors/panel"
import { createWorkspaceConnectorSurface } from "../src/host/workspace-connectors/surface"
import type {
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorToolsSnapshot,
} from "../src/shared/workspace-connectors"
import { brokerSetup } from "./connectors-support"
import { wikiConnector } from "./support/workspace-connectors"

const owner = { kind: "owner" }
const guest = { kind: "share" }
const refusal = "only the owner of this DSH manages the connectors of Workspaces"

function setup() {
  const broker = brokerSetup()
  broker.catalog.register(wikiConnector())
  const workspaces = [{ id: "w1", title: "Notes", path: "/src/notes" }]
  const panel = createWorkspaceConnectorPanel({
    surface: createWorkspaceConnectorSurface({
      catalog: broker.catalog,
      settings: broker.settings,
      permissions: broker.permissions,
      usableAccounts: (subject, connector) =>
        broker.accounts.usable(subject, connector).map((record) => record.id),
      workspaces: () => workspaces.map((workspace) => workspace.id),
      canWriteFiles: () => false,
      subscribeWrites: () => () => {},
      subscribeAccounts: (listener) => broker.connectionStore.subscribe(listener),
    }),
    catalog: broker.catalog,
    settings: broker.settings,
    permissions: broker.permissions,
    accounts: broker.accounts,
    store: broker.connectionStore,
    workspaces: () => workspaces,
    onWorkspaces: () => () => {},
  })
  return { ...broker, panel }
}

function serviceWith(panel: ReturnType<typeof setup>["panel"], principal: () => unknown) {
  const ctx = new Context()
  const caller = ctx.extend({
    get invocation() {
      return { peer: { principal: principal() } }
    },
  })
  return new WorkspaceConnectorsRemoteService(caller, panel)
}

describe("the Workspace connectors Remote", () => {
  it("passes the owner's calls to the panel", async () => {
    const s = setup()
    const service = serviceWith(s.panel, () => owner)
    const view = await service.configure("w1", "wiki", { enabled: true, values: {} })
    expect(view).toMatchObject({ enabled: true })
    expect(view.connector.id).toBe("wiki")
  })

  it("streams a snapshot for the owner and stops when the caller aborts", async () => {
    const s = setup()
    const service = serviceWith(s.panel, () => owner)
    const controller = new AbortController()
    const iterator = service.watch("w1", controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    const snapshot = first.value as WorkspaceConnectorsSnapshot
    expect(snapshot).toMatchObject({ workspaceId: "w1", title: "Notes", path: "/src/notes" })
    expect(snapshot.connectors.map((view) => view.connector.id)).toEqual(["wiki"])
    controller.abort()
    expect((await iterator.next()).done).toBe(true)
  })

  it("streams the names of the Workspace connector tools for the owner", async () => {
    const s = setup()
    const service = serviceWith(s.panel, () => owner)
    const controller = new AbortController()
    const iterator = service.watchTools(controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value as WorkspaceConnectorToolsSnapshot).toEqual({
      tools: ["wiki_edit", "wiki_purge", "wiki_search"],
    })
    controller.abort()
    expect((await iterator.next()).done).toBe(true)
  })

  it("refuses every call from anyone but the owner", async () => {
    const s = setup()
    const service = serviceWith(s.panel, () => guest)
    await expect(service.configure("w1", "wiki", { enabled: true, values: {} })).rejects.toThrow(
      refusal,
    )
    await expect(
      service.setPermission("w1", { connectorId: "wiki", tool: "edit", permission: "allow" }),
    ).rejects.toThrow(refusal)
    await expect(service.setGrant("w1", "conn-a", true)).rejects.toThrow(refusal)
    const iterator = service.watch("w1")[Symbol.asyncIterator]()
    await expect(iterator.next()).rejects.toThrow(refusal)
    const tools = service.watchTools()[Symbol.asyncIterator]()
    await expect(tools.next()).rejects.toThrow(refusal)
    expect(s.workspaceSettings.rows.size).toBe(0)
  })

  it("refuses a call that has no invocation at all", async () => {
    const s = setup()
    const service = new WorkspaceConnectorsRemoteService(new Context(), s.panel)
    await expect(service.configure("w1", "wiki", { enabled: true, values: {} })).rejects.toThrow(
      refusal,
    )
  })
})
