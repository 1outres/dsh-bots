import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { GrantAccessGroup } from "../src/client/accounts/GrantAccessGroup"
import { SignInAgainForm } from "../src/client/accounts/SignInAgainForm"
import { createSignInSeats, SignInSeatsProvider } from "../src/client/accounts/sign-in-slot"
import type { ConnectionsFeed } from "../src/client/connections-model"
import { createConnectorsHub } from "../src/client/connectors-hub"
import type { ConnectorsModel, ConnectorsState } from "../src/client/connectors-model"
import { createStore } from "../src/client/observable"
import { ConnectorsSection } from "../src/client/settings/ConnectorsSection"
import { connectorDetail } from "../src/client/settings/connectors-pages"
import {
  createWorkspaceConnectorsHub,
  type WorkspaceConnectorsModel,
  type WorkspaceConnectorsState,
} from "../src/client/workspace-connectors/model"
import { workspaceConnectorDetail } from "../src/client/workspace-connectors/pages"
import { WorkspaceConnectorsSection } from "../src/client/workspace-connectors/WorkspaceConnectorsSection"
import type { BotConnectionsSnapshot, ConnectionProviderView } from "../src/shared/connections"
import {
  type BotConnectorAccount,
  botSubject,
  type ConnectorDescriptor,
} from "../src/shared/connectors"
import type { BotWorkspacesSnapshot } from "../src/shared/workspaces"
import { bot, t, value } from "./support/client"
import { idleConnections, idleSenders, probeView } from "./support/connectors-client"

const google: ConnectionProviderView = {
  id: "google",
  name: "Google",
  services: [
    { connectorId: "gmail", name: "Gmail", scopes: [] },
    { connectorId: "gdrive", name: "Google Drive", scopes: [] },
  ],
  method: {
    kind: "oauth",
    client: { kind: "configured", clientId: "id", secretSet: true, configured: true },
    callbackPath: "/cb",
  },
  development: false,
}

const drive: ConnectorDescriptor = {
  id: "gdrive",
  name: "Google Drive",
  subjects: ["bot", "workspace"],
  sessions: "bot",
  settings: [],
  minimumSpec: {},
  requires: [],
  tools: [],
  connections: { kind: "oauth", provider: "google", scopes: [] },
}

const account = (change: Partial<BotConnectorAccount>): BotConnectorAccount => ({
  connectionId: "conn-1",
  label: "Alice",
  email: "alice@example.com",
  method: "oauth",
  status: "active",
  granted: false,
  ...change,
})

const connectionsSnapshot: BotConnectionsSnapshot = {
  providers: [google],
  connections: [],
  attempts: [],
  removals: [],
}

const readyConnections = (): ConnectionsFeed => ({
  ...idleConnections(),
  getSnapshot: () => ({ status: "ready", snapshot: connectionsSnapshot }),
})

const text = (value: { readonly en: string }) => value.en

describe("the group that gives access to a connector", () => {
  const render = (accounts: readonly BotConnectorAccount[], feed = readyConnections()) =>
    renderToStaticMarkup(
      createElement(GrantAccessGroup, {
        t,
        text,
        view: { connector: drive, enabled: true, values: {}, permissions: [], accounts },
        subject: botSubject("a"),
        connections: feed,
        accounts: feed.getSnapshot(),
      }),
    )

  it("lists each account without access with a button to give it", () => {
    const html = render([
      account({}),
      account({ connectionId: "conn-2", email: "bob@example.com" }),
    ])
    expect(html).toContain('data-dshb-connector-grant="gdrive"')
    expect(html).toContain("alice@example.com")
    expect(html).toContain('data-dshb-connector-grant-start="conn-1"')
    expect(html).toContain('data-dshb-connector-grant-start="conn-2"')
    expect(html).toContain("connectors.access.give")
    expect(html).toContain("connectors.access.missing(Google Drive)")
  })

  it("shows nothing when every account has access", () => {
    expect(render([account({ granted: true })])).toBe("")
  })

  it("shows nothing while the accounts are still loading", () => {
    expect(render([account({})], idleConnections())).toBe("")
  })
})

describe("the connector page of a bot", () => {
  const fakeModel = (state: ConnectorsState) => {
    const store = createStore<ConnectorsState>(state)
    const model: ConnectorsModel = {
      getSnapshot: store.getSnapshot,
      subscribe: store.subscribe,
      configure: vi.fn(),
      setPermission: vi.fn(),
      retry: vi.fn(),
      dispose: vi.fn(),
    }
    return model
  }
  const render = (accounts: readonly BotConnectorAccount[]) => {
    const view = { ...probeView({ enabled: true, descriptor: drive }), accounts }
    const hub = createConnectorsHub(() =>
      fakeModel({ status: "ready", snapshot: { botId: "a", connectors: [view] } }),
    )
    hub.feed("a").subscribe(() => {})
    return renderToStaticMarkup(
      createElement(ConnectorsSection, {
        t,
        bot: bot("a", "m"),
        page: { detail: connectorDetail("gdrive"), open() {}, replace() {}, back() {} },
        close: () => {},
        confirm: async () => false,
        connectors: hub,
        connections: readyConnections(),
        senders: idleSenders(),
        openConnectionSettings: () => {},
        text,
      }),
    )
  }

  it("offers to give access to an account that has not granted the connector", () => {
    const html = render([account({})])
    expect(html).toContain('data-dshb-connector-grant="gdrive"')
    expect(html).toContain('data-dshb-connector-grant-start="conn-1"')
  })

  it("has no such group when the account has access", () => {
    expect(render([account({ granted: true })])).not.toContain("data-dshb-connector-grant=")
  })
})

describe("the connector page of a Workspace", () => {
  const listed: BotWorkspacesSnapshot = {
    grants: [],
    workspaces: [{ workspaceId: "w1", title: "dsh-bots", path: "/home/me/dsh-bots" }],
  }
  const render = (accounts: readonly BotConnectorAccount[]) => {
    const store = createStore<WorkspaceConnectorsState>({
      status: "ready",
      snapshot: {
        workspaceId: "w1",
        title: "dsh-bots",
        path: "/home/me/dsh-bots",
        connectors: [{ connector: drive, enabled: true, values: {}, permissions: [], accounts }],
      },
    })
    const model: WorkspaceConnectorsModel = {
      getSnapshot: store.getSnapshot,
      subscribe: store.subscribe,
      configure: vi.fn(),
      setPermission: vi.fn(),
      setGrant: vi.fn(),
      dispose: vi.fn(),
    }
    const hub = createWorkspaceConnectorsHub(() => model)
    hub.feed("w1").subscribe(() => {})
    return renderToStaticMarkup(
      createElement(SignInSeatsProvider, {
        seats: createSignInSeats(),
        children: createElement(WorkspaceConnectorsSection, {
          t,
          page: {
            detail: workspaceConnectorDetail("w1", "gdrive"),
            open() {},
            replace() {},
            back() {},
          },
          close: () => {},
          confirm: async () => false,
          workspaces: value(listed),
          connectors: hub,
          connections: readyConnections(),
          openConnectionSettings: () => {},
          text,
        }),
      }),
    )
  }

  it("offers to give access to an account that has not granted the connector", () => {
    const html = render([account({})])
    expect(html).toContain('data-dshb-connector-grant="gdrive"')
    expect(html).toContain('data-dshb-connector-grant-start="conn-1"')
  })

  it("has no such group when the account has access", () => {
    expect(render([account({ granted: true })])).not.toContain("data-dshb-connector-grant=")
  })
})

describe("the form to sign in again", () => {
  const html = renderToStaticMarkup(
    createElement(SignInAgainForm, {
      t,
      provider: google,
      connectionId: "conn-1",
      choices: [
        { connectorId: "gmail", name: "Gmail", held: true },
        { connectorId: "gdrive", name: "Google Drive", held: false },
      ],
      busy: false,
      onCancel: () => {},
      onStart: () => {},
    }),
  )

  it("shows what the account has on and locked, and what it lacks on and free", () => {
    const rows = html.split("<button").filter((part) => part.includes("data-dshb-connect-service"))
    const gmail = rows.find((part) => part.includes('data-dshb-connect-service="gmail"'))
    const gdrive = rows.find((part) => part.includes('data-dshb-connect-service="gdrive"'))
    expect(gmail).toContain('aria-checked="true"')
    expect(gmail).toContain("disabled")
    expect(gdrive).toContain('aria-checked="true"')
    expect(gdrive).not.toContain("disabled")
    expect(html).toContain("connections.again.kept")
  })

  it("can be cancelled or started", () => {
    expect(html).toContain("form.cancel")
    expect(html).toContain("connections.connect.start(Google)")
    expect(html).toContain("data-dshb-connect")
  })
})
