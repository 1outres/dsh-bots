import { describe, expect, it } from "vitest"
import { grantAccessOf, grantAccessRequestOf } from "../src/client/accounts/grant-access"
import type { ConnectorShown } from "../src/client/connector-shown"
import type { BotConnectionsSnapshot, ConnectionProviderView } from "../src/shared/connections"
import type { BotConnectorAccount, ConnectorDescriptor } from "../src/shared/connectors"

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

const notes: ConnectionProviderView = {
  id: "notes",
  name: "Notes",
  services: [{ connectorId: "gdrive", name: "Notes", scopes: [] }],
  method: {
    kind: "credential",
    server: { kind: "asked", label: { en: "URL" }, example: "https://notes.example.com" },
    fields: [],
  },
  development: false,
}

const snapshot: BotConnectionsSnapshot = {
  providers: [google, notes],
  connections: [],
  attempts: [],
  removals: [],
}

const plain: ConnectorDescriptor = {
  id: "gdrive",
  name: "Google Drive",
  subjects: ["bot", "workspace"],
  sessions: "bot",
  settings: [],
  minimumSpec: {},
  requires: [],
  tools: [],
}

const drive: ConnectorDescriptor = {
  ...plain,
  connections: { kind: "oauth", provider: "google", scopes: [] },
}

const account = (change: Partial<BotConnectorAccount>): BotConnectorAccount => ({
  connectionId: "conn-1",
  label: "Alice",
  email: "alice@example.com",
  method: "oauth",
  status: "active",
  granted: true,
  ...change,
})

const shown = (
  accounts: readonly BotConnectorAccount[] | undefined,
  connector: ConnectorDescriptor = drive,
): ConnectorShown => ({
  connector,
  enabled: true,
  values: {},
  permissions: [],
  ...(accounts === undefined ? {} : { accounts }),
})

describe("accounts that need access to a connector", () => {
  it("lists the active accounts that have not granted the connector", () => {
    const missing = account({ connectionId: "conn-2", granted: false })
    expect(grantAccessOf(shown([account({}), missing]), snapshot)).toEqual({
      provider: google,
      accounts: [missing],
    })
  })

  it("leaves out accounts that need a new sign-in first or are gone", () => {
    expect(
      grantAccessOf(
        shown([
          account({ granted: false, status: "needs-reauth" }),
          account({ connectionId: "conn-2", granted: false, status: "revoked" }),
          account({ connectionId: "conn-3", granted: false, status: "error" }),
        ]),
        snapshot,
      ),
    ).toBeUndefined()
  })

  it("has nothing to show when every account has access or none is assigned", () => {
    expect(grantAccessOf(shown([account({})]), snapshot)).toBeUndefined()
    expect(grantAccessOf(shown([]), snapshot)).toBeUndefined()
    expect(grantAccessOf(shown(undefined), snapshot)).toBeUndefined()
  })

  it("only applies to a connector that signs in with OAuth", () => {
    const keyed: ConnectorDescriptor = {
      ...drive,
      connections: { kind: "credential", provider: "notes" },
    }
    expect(grantAccessOf(shown([account({ granted: false })], keyed), snapshot)).toBeUndefined()
    expect(grantAccessOf(shown([account({ granted: false })], plain), snapshot)).toBeUndefined()
  })

  it("needs the provider to be known and to offer the connector", () => {
    const unknown: BotConnectionsSnapshot = { ...snapshot, providers: [notes] }
    expect(grantAccessOf(shown([account({ granted: false })]), unknown)).toBeUndefined()
    const without: BotConnectionsSnapshot = {
      ...snapshot,
      providers: [{ ...google, services: [google.services[0] as never] }],
    }
    expect(grantAccessOf(shown([account({ granted: false })]), without)).toBeUndefined()
  })

  it("asks for the connector on the account that is signed in again", () => {
    expect(grantAccessRequestOf("gdrive", account({ connectionId: "conn-2" }))).toEqual({
      services: ["gdrive"],
      connectionId: "conn-2",
    })
  })
})
