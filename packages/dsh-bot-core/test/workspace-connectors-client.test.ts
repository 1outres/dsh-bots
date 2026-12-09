import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { botAssignment, signInSubjectOf } from "../src/client/accounts/assignment"
import { createSignInSeats, SignInSeatsProvider } from "../src/client/accounts/sign-in-slot"
import type { ConnectionsFeed } from "../src/client/connections-model"
import { ConnectorsError } from "../src/client/connectors-model"
import { en, ja } from "../src/client/i18n"
import { createStore } from "../src/client/observable"
import type { RemoteMount, WorkspaceConnectorsRemote } from "../src/client/remote"
import { LOOSENING_TEXT } from "../src/client/settings/ConnectorTools"
import {
  WORKSPACE_CONNECTORS_SECTION,
  workspaceConnectorsSection,
} from "../src/client/wiring/workspace-connectors"
import {
  createWorkspaceConnectorsHub,
  createWorkspaceConnectorsModel,
  type WorkspaceConnectorsModel,
  type WorkspaceConnectorsState,
} from "../src/client/workspace-connectors/model"
import {
  workspaceAccountsDetail,
  workspaceConnectorDetail,
  workspaceDetail,
  workspacesPageOf,
  workspacesParentOf,
} from "../src/client/workspace-connectors/pages"
import {
  assignedConnections,
  needsAccount,
  workspaceAssignment,
  workspaceConnectorChange,
} from "../src/client/workspace-connectors/view"
import { WorkspaceConnectorsSection } from "../src/client/workspace-connectors/WorkspaceConnectorsSection"
import type {
  BotConnectionsSnapshot,
  ConnectionProviderView,
  ConnectionView,
} from "../src/shared/connections"
import {
  type BotConnectorAccount,
  botSubject,
  type ConnectorDescriptor,
  type ConnectorPermission,
  workspaceSubject,
} from "../src/shared/connectors"
import type {
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorView,
} from "../src/shared/workspace-connectors"
import type { BotWorkspacesSnapshot } from "../src/shared/workspaces"
import { t, value } from "./support/client"
import { idleConnections } from "./support/connectors-client"

const gmail: ConnectorDescriptor = {
  id: "gmail",
  name: "Gmail",
  subjects: ["bot", "workspace"],
  sessions: "bot",
  settings: [
    {
      key: "signature",
      kind: "text",
      agent: { note: "Test setting.", change: "free" },
      label: { en: "Signature" },
      default: "",
      maxLength: 40,
    },
  ],
  minimumSpec: {},
  requires: [],
  tools: [
    { name: "search", toolName: "gmail_search", description: "Search mail.", permission: "allow" },
    { name: "send", toolName: "gmail_send", description: "Send a mail.", permission: "ask" },
  ],
  connections: { kind: "oauth", provider: "google", scopes: [] },
  events: {
    kinds: [{ kind: "mail", label: { en: "New mail" } }],
    delivery: "notify",
    intervalMs: 60_000,
  },
}

const aliceAccount: BotConnectorAccount = {
  connectionId: "conn-1",
  label: "Alice",
  email: "alice@example.com",
  method: "oauth",
  status: "active",
  granted: true,
}

function connectorView(
  options: {
    enabled?: boolean
    accounts?: readonly BotConnectorAccount[]
    overrides?: Readonly<Record<string, ConnectorPermission>>
    descriptor?: ConnectorDescriptor
  } = {},
): WorkspaceConnectorView {
  const descriptor = options.descriptor ?? gmail
  return {
    connector: descriptor,
    enabled: options.enabled ?? false,
    values: { signature: "Hi" },
    permissions: descriptor.tools.map((tool) => {
      const override = options.overrides?.[tool.name]
      return {
        connectorId: descriptor.id,
        tool: tool.name,
        default: tool.permission,
        ...(override === undefined ? {} : { override }),
        effective: override ?? tool.permission,
      }
    }),
    accounts: options.accounts ?? [],
  }
}

const snapshotOf = (...connectors: WorkspaceConnectorView[]): WorkspaceConnectorsSnapshot => ({
  workspaceId: "w1",
  title: "dsh-bots",
  path: "/home/me/dsh-bots",
  connectors,
})

const ready = (...connectors: WorkspaceConnectorView[]): WorkspaceConnectorsState => ({
  status: "ready",
  snapshot: snapshotOf(...connectors),
})

const listed: BotWorkspacesSnapshot = {
  grants: [],
  workspaces: [
    { workspaceId: "w1", title: "dsh-bots", path: "/home/me/dsh-bots" },
    { workspaceId: "w2", title: "notes", path: "/home/me/notes" },
  ],
}

const google: ConnectionProviderView = {
  id: "google",
  name: "Google",
  services: [{ connectorId: "gmail", name: "Gmail", scopes: [] }],
  method: {
    kind: "oauth",
    client: { kind: "configured", clientId: "id", secretSet: true, configured: true },
    callbackPath: "/cb",
  },
  development: false,
}

const account = (id: string, label: string, email: string): ConnectionView => ({
  id,
  provider: "google",
  services: ["gmail"],
  label,
  method: "oauth",
  account: { subject: id, email },
  grantedScopes: [],
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: [],
})

const connectionsSnapshot: BotConnectionsSnapshot = {
  providers: [google],
  connections: [
    account("conn-1", "Alice", "alice@example.com"),
    account("conn-2", "Bob", "bob@example.com"),
  ],
  attempts: [],
  removals: [],
}

const readyConnections = (): ConnectionsFeed => ({
  ...idleConnections(),
  getSnapshot: () => ({ status: "ready", snapshot: connectionsSnapshot }),
})

function fakeModel() {
  const state = createStore<WorkspaceConnectorsState>({ status: "loading" })
  const view = connectorView()
  const model: WorkspaceConnectorsModel & { state: typeof state } = {
    state,
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    configure: vi.fn(async () => view),
    setPermission: vi.fn(async () => view),
    setGrant: vi.fn(async () => snapshotOf(view)),
    dispose: vi.fn(),
  }
  return model
}

function render(
  detail: string | null,
  state: WorkspaceConnectorsState = { status: "loading" },
  options: {
    workspaces?: BotWorkspacesSnapshot | undefined
    connections?: ConnectionsFeed
  } = {},
) {
  const model = fakeModel()
  model.state.set(state)
  const hub = createWorkspaceConnectorsHub(() => model)
  hub.feed("w1").subscribe(() => {})
  return renderToStaticMarkup(
    createElement(SignInSeatsProvider, {
      seats: createSignInSeats(),
      children: createElement(WorkspaceConnectorsSection, {
        t,
        page: { detail, open() {}, replace() {}, back() {} },
        close: () => {},
        confirm: async () => false,
        workspaces: value("workspaces" in options ? options.workspaces : listed),
        connectors: hub,
        connections: options.connections ?? idleConnections(),
        openConnectionSettings: () => {},
        text: (text) => text.en,
      }),
    }),
  )
}

function mounted(workspaceConnectors: Partial<WorkspaceConnectorsRemote>): Promise<RemoteMount> {
  return Promise.resolve({
    status: "mounted",
    remote: { workspaceConnectors } as never,
  })
}

function streamOf(...snapshots: WorkspaceConnectorsSnapshot[]) {
  const dispose = vi.fn()
  return {
    dispose,
    handle: {
      dispose,
      async *[Symbol.asyncIterator]() {
        yield* snapshots
        await new Promise(() => {})
      },
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(ConnectorsError)
  return (error as ConnectorsError).failure
}

const generation = createStore<object | undefined>(undefined)

describe("workspace connector pages", () => {
  it("names each page of a Workspace and reads it back, whatever the ids hold", () => {
    expect(workspacesPageOf(null)).toEqual({ kind: "list" })
    expect(workspacesPageOf(workspaceDetail("a/b:c"))).toEqual({
      kind: "workspace",
      workspaceId: "a/b:c",
    })
    expect(workspacesPageOf(workspaceConnectorDetail("a/b:c", "gmail"))).toEqual({
      kind: "connector",
      workspaceId: "a/b:c",
      connectorId: "gmail",
    })
    expect(workspacesPageOf(workspaceAccountsDetail("w1", "google"))).toEqual({
      kind: "accounts",
      workspaceId: "w1",
      provider: "google",
    })
    expect(workspacesPageOf("something else")).toEqual({ kind: "list" })
  })

  it("goes back from a connector or its accounts to the Workspace, and from the Workspace to the list", () => {
    expect(workspacesParentOf(workspaceConnectorDetail("w1", "gmail"))).toBe(workspaceDetail("w1"))
    expect(workspacesParentOf(workspaceAccountsDetail("w1", "google"))).toBe(workspaceDetail("w1"))
    expect(workspacesParentOf(workspaceDetail("w1"))).toBeNull()
  })
})

describe("workspace connector view", () => {
  it("sends only whether it is on and its values", () => {
    const view = connectorView({ enabled: true })
    expect(
      workspaceConnectorChange(view, { kind: "value", key: "signature", value: "Bye" }),
    ).toEqual({ enabled: true, values: { signature: "Bye" } })
    expect(workspaceConnectorChange(view, { kind: "enabled", enabled: false })).toEqual({
      enabled: false,
      values: { signature: "Hi" },
    })
  })

  it("needs an account only when it is on, uses accounts and has none", () => {
    expect(needsAccount(connectorView({ enabled: true }))).toBe(true)
    expect(needsAccount(connectorView({ enabled: false }))).toBe(false)
    expect(needsAccount(connectorView({ enabled: true, accounts: [aliceAccount] }))).toBe(false)
    const { connections: _connections, ...plain } = gmail
    expect(needsAccount(connectorView({ enabled: true, descriptor: plain }))).toBe(false)
  })

  it("knows the accounts given to the Workspace from its connectors", () => {
    const outline = { ...gmail, id: "outline", name: "Outline" }
    const bob = { ...aliceAccount, connectionId: "conn-2", label: "Bob" }
    expect([
      ...assignedConnections(
        snapshotOf(
          connectorView({ accounts: [aliceAccount] }),
          connectorView({ descriptor: outline, accounts: [aliceAccount, bob] }),
        ),
      ),
    ]).toEqual(["conn-1", "conn-2"])
  })
})

describe("workspaceAssignment", () => {
  it("reads the accounts of the snapshot and gives them through setGrant, with no bot to sign in for", async () => {
    const setGrant = vi.fn(async () => snapshotOf())
    const assignment = workspaceAssignment(
      snapshotOf(connectorView({ accounts: [aliceAccount] })),
      { setGrant },
    )
    expect(assignment.subject).toEqual({ kind: "workspace", workspaceId: "w1" })
    expect(assignment.assigned(account("conn-1", "Alice", "alice@example.com"))).toBe(true)
    expect(assignment.assigned(account("conn-2", "Bob", "bob@example.com"))).toBe(false)
    await assignment.assign("conn-2", true)
    expect(setGrant).toHaveBeenCalledWith("conn-2", true)
    expect(signInSubjectOf(assignment)).toEqual({ subject: workspaceSubject("w1") })
    expect(signInSubjectOf(botAssignment("b1", idleConnections()))).toEqual({
      subject: botSubject("b1"),
    })
    expect(signInSubjectOf(undefined)).toEqual({})
  })
})

describe("createWorkspaceConnectorsModel", () => {
  it("follows the Workspace's snapshots and stops on dispose", async () => {
    const stream = streamOf(snapshotOf())
    const watch = vi.fn(() => stream.handle)
    const model = createWorkspaceConnectorsModel({ mount: mounted({ watch }), generation }, "w1")
    expect(model.getSnapshot()).toEqual({ status: "loading" })
    await settle()
    expect(watch).toHaveBeenCalledWith("w1")
    expect(model.getSnapshot()).toEqual({ status: "ready", snapshot: snapshotOf() })
    model.dispose()
    expect(stream.dispose).toHaveBeenCalled()
  })

  it("reports a failed mount for the stream and every change", async () => {
    const model = createWorkspaceConnectorsModel(
      { mount: Promise.resolve({ status: "failed", error: "no" }), generation },
      "w1",
    )
    await settle()
    expect(model.getSnapshot()).toEqual({
      status: "failed",
      failure: { kind: "mount", message: "no" },
    })
    expect((await failureOf(model.setGrant("conn-1", true))).kind).toBe("mount")
  })

  it("sends each change for its Workspace and types the refusals", async () => {
    const view = connectorView()
    const configure = vi
      .fn<WorkspaceConnectorsRemote["configure"]>()
      .mockResolvedValueOnce({ ok: true, value: view })
    const setPermission = vi
      .fn<WorkspaceConnectorsRemote["setPermission"]>()
      .mockResolvedValueOnce({
        ok: false,
        error: { message: "that account is not assigned to this Workspace" },
      })
    const setGrant = vi
      .fn<WorkspaceConnectorsRemote["setGrant"]>()
      .mockRejectedValueOnce(new Error("offline"))
    const model = createWorkspaceConnectorsModel(
      {
        mount: mounted({ watch: () => streamOf().handle, configure, setPermission, setGrant }),
        generation,
      },
      "w1",
    )
    const change = { enabled: true, values: { signature: "Hi" } }
    await expect(model.configure("gmail", change)).resolves.toBe(view)
    expect(configure).toHaveBeenCalledWith("w1", "gmail", change)
    const permission = { connectorId: "gmail", tool: "send", permission: "allow" as const }
    expect(await failureOf(model.setPermission(permission))).toEqual({
      kind: "refused",
      message: "that account is not assigned to this Workspace",
    })
    expect(setPermission).toHaveBeenCalledWith("w1", permission)
    expect(await failureOf(model.setGrant("conn-1", true))).toEqual({
      kind: "connection",
      message: "offline",
    })
    expect(setGrant).toHaveBeenCalledWith("w1", "conn-1", true)
    model.dispose()
  })
})

describe("workspace connectors hub", () => {
  it("shares one stream per Workspace and changes through it", async () => {
    const model = fakeModel()
    const open = vi.fn(() => model)
    const hub = createWorkspaceConnectorsHub(open)
    const feed = hub.feed("w1")
    expect(hub.feed("w1")).toBe(feed)
    await expect(feed.setGrant("conn-1", true)).rejects.toThrow(/of "w1" are not followed/)
    const offA = feed.subscribe(() => {})
    const offB = feed.subscribe(() => {})
    expect(open).toHaveBeenCalledWith("w1")
    expect(open).toHaveBeenCalledTimes(1)
    await feed.setGrant("conn-1", true)
    await feed.configure("gmail", { enabled: true, values: {} })
    await feed.setPermission({ connectorId: "gmail", tool: "send", permission: null })
    expect(model.setGrant).toHaveBeenCalledWith("conn-1", true)
    expect(model.configure).toHaveBeenCalledWith("gmail", { enabled: true, values: {} })
    offA()
    offB()
    expect(model.dispose).toHaveBeenCalledTimes(1)
  })
})

describe("WorkspaceConnectorsSection: the list", () => {
  it("lists the DSH Workspaces with their path, each opening its page", () => {
    const html = render(null)
    expect(html).toContain("global.workspaces")
    expect(html).toContain('data-dshb-workspace="w1"')
    expect(html).toContain('data-dshb-workspace="w2"')
    expect(html).toContain("/home/me/dsh-bots")
    expect(html).toContain('class="dshb-ui-row-open"')
  })

  it("keeps a row while the Workspaces load, and says when there is none", () => {
    expect(render(null, undefined, { workspaces: undefined })).toContain(
      "workspaceConnectors.loading",
    )
    expect(render(null, undefined, { workspaces: { grants: [], workspaces: [] } })).toContain(
      "workspaceConnectors.none",
    )
  })
})

describe("WorkspaceConnectorsSection: a Workspace", () => {
  it("lists its connectors on, then off, each with a switch and no readiness", () => {
    const outline = { ...gmail, id: "outline", name: "Outline" }
    const html = render(
      workspaceDetail("w1"),
      ready(
        connectorView({ descriptor: outline }),
        connectorView({ enabled: true, accounts: [aliceAccount] }),
      ),
    )
    expect(html).toContain('data-dshb-workspace-page="w1"')
    expect(html).toContain("dsh-bots")
    expect(html.indexOf("connectors.group.on")).toBeLessThan(html.indexOf("connectors.group.off"))
    expect(html.indexOf('data-dshb-connector="gmail"')).toBeLessThan(
      html.indexOf('data-dshb-connector="outline"'),
    )
    expect(html).toMatch(/aria-checked="true" aria-label="connectors.enabled\(Gmail\)"/)
    expect(html).toContain("alice@example.com")
    expect(html).not.toContain("data-dshb-connector-state")
    expect(html).not.toContain("workspaceConnectors.connectAccount")
  })

  it("asks for an account on a connector that is on and has none", () => {
    const html = render(workspaceDetail("w1"), ready(connectorView({ enabled: true })))
    expect(html).toMatch(/data-tone="warning">workspaceConnectors.connectAccount/)
    expect(render(workspaceDetail("w1"), ready(connectorView()))).not.toContain(
      "workspaceConnectors.connectAccount",
    )
  })

  it("shows its accounts by provider, counting only those given to the Workspace", () => {
    const html = render(
      workspaceDetail("w1"),
      ready(connectorView({ enabled: true, accounts: [aliceAccount] })),
      { connections: readyConnections() },
    )
    expect(html).toContain('data-dshb-provider="google"')
    expect(html).toContain('data-dshb-provider-standing="connected"')
    expect(html).toContain("connections.count.one(1)")
  })

  it("keeps a row while it loads, says why it cannot be read, and when nothing serves Workspaces", () => {
    expect(render(workspaceDetail("w1"))).toContain("connectors.loading")
    expect(
      render(workspaceDetail("w1"), {
        status: "failed",
        failure: { kind: "refused", message: "only the owner" },
      }),
    ).toContain("workspaceConnectors.unavailable(only the owner)")
    expect(render(workspaceDetail("w1"), ready())).toContain("workspaceConnectors.noConnectors")
  })

  it("says when the Workspace is gone from DSH", () => {
    expect(render(workspaceDetail("w9"), ready())).toContain("workspaceConnectors.gone")
  })
})

describe("WorkspaceConnectorsSection: a connector of a Workspace", () => {
  const page = workspaceConnectorDetail("w1", "gmail")

  it("goes back to the Workspace, saves its settings as they change and sets its tools", () => {
    const html = render(page, ready(connectorView({ enabled: true, overrides: { send: "allow" } })))
    expect(html).toMatch(/data-dshb-page-back=""[^>]*>.*dsh-bots<\/button>/)
    expect(html).toContain('data-dshb-connector-detail="gmail"')
    expect(html).toContain('data-dshb-connector-field="signature"')
    expect(html).toContain('value="Hi"')
    expect(html).toContain("connectors.tools.title(2)")
    expect(html).toMatch(
      /data-dshb-connector-tool="gmail_send" data-effective="allow" data-overridden=""/,
    )
    expect(html).not.toContain("data-dshb-connector-events")
    expect(html).not.toContain("data-dshb-connector-readiness")
    expect(html).not.toContain("data-dshb-connector-retry")
    expect(html).not.toContain("data-dshb-sender-accounts")
  })

  it("keeps the way back to the Workspace while it loads or cannot be read", () => {
    const back = /data-dshb-page-back=""[^>]*>.*dsh-bots<\/button>/
    expect(render(page)).toMatch(back)
    expect(
      render(page, { status: "failed", failure: { kind: "connection", message: "offline" } }),
    ).toMatch(back)
    expect(render(workspaceAccountsDetail("w1", "google"), ready())).toMatch(back)
    expect(render(workspaceDetail("w1"), ready())).not.toContain("data-dshb-page-back")
  })

  it("points at the accounts when it is on and has none", () => {
    const html = render(page, ready(connectorView({ enabled: true })))
    expect(html).toContain("data-dshb-connector-account-needed")
    expect(html).toContain("workspaceConnectors.connectAccount")
    expect(
      render(page, ready(connectorView({ enabled: true, accounts: [aliceAccount] }))),
    ).not.toContain("data-dshb-connector-account-needed")
  })
})

describe("WorkspaceConnectorsSection: the accounts of a provider", () => {
  it("goes back to the Workspace, switches each account for it and lets the owner add one", () => {
    const html = render(
      workspaceAccountsDetail("w1", "google"),
      ready(connectorView({ accounts: [aliceAccount] })),
      { connections: readyConnections() },
    )
    expect(html).toMatch(/data-dshb-page-back=""[^>]*>.*dsh-bots<\/button>/)
    expect(html).toContain('data-dshb-accounts-page="google"')
    expect(html).toMatch(/aria-checked="true" aria-label="workspaceConnectors.assigned\(Alice\)"/)
    expect(html).toMatch(/aria-checked="false" aria-label="workspaceConnectors.assigned\(Bob\)"/)
    expect(html).toContain("data-dshb-connections-add")
  })
})

describe("the Workspaces section", () => {
  it("is a dsh-bots settings section whose connector and account pages go back to their Workspace", () => {
    const section = workspaceConnectorsSection({
      workspaces: value(listed),
      connectors: createWorkspaceConnectorsHub(() => fakeModel()),
      connections: idleConnections(),
      openConnectionSettings: () => {},
      text: (text) => text.en,
    })
    expect(section.id).toBe(WORKSPACE_CONNECTORS_SECTION)
    expect(section.label(t)).toBe("global.workspaces")
    expect(section.parentOf?.(workspaceConnectorDetail("w1", "gmail"))).toBe(workspaceDetail("w1"))
  })
})

describe("the texts of Workspace connectors", () => {
  it("name the section like DSH and ask for an account in English and Japanese", () => {
    expect(en["global.workspaces"]).toBe("Workspaces")
    expect(ja["global.workspaces"]).toBe("ワークスペース")
    expect(en["workspaceConnectors.connectAccount"]).toBe("Connect an account")
    expect(ja["workspaceConnectors.connectAccount"]).toBe("アカウントをつないでください")
  })

  it("speak of the Workspace's sessions, not of a bot, when a tool is allowed", () => {
    for (const key of Object.values(LOOSENING_TEXT.workspace)) {
      expect(en[key]).not.toMatch(/bot/i)
      expect(ja[key]).not.toContain("ボット")
    }
    expect(Object.values(LOOSENING_TEXT.bot)).toEqual([
      "connectors.confirm.allow.ask",
      "connectors.confirm.allow.disallow",
    ])
  })
})
