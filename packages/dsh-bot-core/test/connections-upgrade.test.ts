import { describe, expect, it } from "vitest"
import type { BotConnectionProvider } from "../src/contract"
import {
  type ClientRecord,
  CONNECTIONS_DOMAIN,
  type GrantRecord,
  grantRecordKey,
  type RemovalRecord,
  type StoredConnectionRecord,
  type WorkspaceConnectionGrantRecord,
} from "../src/host/connections/domain"
import type { OAuthFetch } from "../src/host/connections/oauth"
import { createConnectionProviders } from "../src/host/connections/providers"
import { createConnectionStore, openConnectionStore } from "../src/host/connections/store"
import { createConnectionTokens } from "../src/host/connections/tokens"
import { createConnectionVault } from "../src/host/connections/vault"
import { botSubject } from "../src/shared/connectors"
import { memoryTable } from "./channels-support"
import { memoryCredentials } from "./connections-support"
import { writeQueue } from "./support/storage"

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"

const GMAIL_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.settings.basic",
]

const VERSION_1_RECORD = {
  id: "conn-0a1b2c",
  provider: "google",
  services: ["gmail"],
  label: "Work mail",
  account: { subject: "1077", email: "ann@example.com", displayName: "Ann" },
  grantedScopes: GMAIL_SCOPES,
  status: "active",
  issuer: TOKEN_ENDPOINT,
  createdAt: 1_000,
  authorizedAt: 2_000,
}

function google(tokenEndpoint: string): BotConnectionProvider {
  return {
    kind: "oauth",
    id: "google",
    name: "Google",
    oauth: {
      authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenEndpoint,
      identityScopes: ["openid", "email"],
    },
    async identify() {
      return { subject: "1077", email: "ann@example.com" }
    },
  }
}

function refreshEndpoint() {
  const urls: string[] = []
  const fetch: OAuthFetch = async (url, init) => {
    urls.push(url)
    const form = Object.fromEntries(new URLSearchParams(init.body))
    const known = form.refresh_token === "refresh-ann" && form.client_secret === "s3cret"
    return {
      status: known ? 200 : 400,
      text: async () =>
        JSON.stringify(
          known ? { access_token: "access-ann", expires_in: 3600 } : { error: "invalid_grant" },
        ),
    }
  }
  return { fetch, urls }
}

async function versionOneInstallation(tokenEndpoint: string) {
  const connections = memoryTable<StoredConnectionRecord>()
  connections.rows.set(
    VERSION_1_RECORD.id,
    CONNECTIONS_DOMAIN.tables.connections.valueSchema.parse(
      VERSION_1_RECORD,
    ) as StoredConnectionRecord,
  )
  const grants = memoryTable<GrantRecord>()
  grants.rows.set(grantRecordKey("b1", VERSION_1_RECORD.id), {
    botId: "b1",
    connectionId: VERSION_1_RECORD.id,
    assignedAt: 2_500,
  })
  const clients = memoryTable<ClientRecord>()
  clients.rows.set("google", { provider: "google", clientId: "client-1", updatedAt: 500 })
  const credentials = memoryCredentials()
  const vault = createConnectionVault(credentials)
  await vault.writeGrant(VERSION_1_RECORD.id, {
    version: 1,
    refreshToken: "refresh-ann",
    scopes: GMAIL_SCOPES,
    subject: "1077",
    email: "ann@example.com",
  })
  const store = await openConnectionStore({
    queue: writeQueue(),
    connections,
    grants,
    workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
    clients,
    pendingRemovals: memoryTable<RemovalRecord>(),
    now: () => 3_000,
  })
  const providers = createConnectionProviders()
  providers.register(google(tokenEndpoint))
  const endpoint = refreshEndpoint()
  const tokens = createConnectionTokens({
    store,
    vault,
    providers,
    client: async () => ({
      clientId: "client-1",
      clientSecret: "s3cret",
      tokenEndpointAuthMethod: "client_secret_post",
    }),
    fetch: endpoint.fetch,
    now: () => 3_000,
    deadline: () => new AbortController().signal,
  })
  return { connections, store, tokens, endpoint }
}

describe("connections storage version 4", () => {
  it("still reads version 1 records", () => {
    expect(CONNECTIONS_DOMAIN.version).toBe(4)
    expect(CONNECTIONS_DOMAIN.compatibleVersions).toEqual([1, 2, 3])
    const schema = CONNECTIONS_DOMAIN.tables.connections.valueSchema
    expect(schema.safeParse(VERSION_1_RECORD).success).toBe(true)
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    expect(schema.safeParse(shared).success).toBe(false)
    expect(
      schema.safeParse({
        ...VERSION_1_RECORD,
        authority: { kind: "oauth", issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
      }).success,
    ).toBe(false)
  })

  it("rewrites a Google connection of version 1 once and keeps its status, bots and tokens", async () => {
    const { connections, store, tokens, endpoint } = await versionOneInstallation(TOKEN_ENDPOINT)
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const upgraded = {
      ...shared,
      authority: { kind: "oauth", issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
    }
    expect(connections.rows.get(VERSION_1_RECORD.id)).toEqual(upgraded)
    expect(CONNECTIONS_DOMAIN.tables.connections.valueSchema.parse(upgraded)).toEqual(upgraded)
    expect(store.get(VERSION_1_RECORD.id)).toEqual(upgraded)
    expect(store.byAccount({ at: "provider", provider: "google", subject: "1077" })?.id).toBe(
      VERSION_1_RECORD.id,
    )
    expect(store.isAssigned(botSubject("b1"), VERSION_1_RECORD.id)).toBe(true)
    expect(store.assigned(botSubject("b1")).map((record) => record.id)).toEqual([
      VERSION_1_RECORD.id,
    ])
    expect(store.client("google")?.clientId).toBe("client-1")
    expect(await tokens.accessToken(VERSION_1_RECORD.id)).toBe("access-ann")
    expect(endpoint.urls).toEqual([TOKEN_ENDPOINT])
    expect(store.get(VERSION_1_RECORD.id)?.status).toBe("active")
  })

  it("keeps the issuer of a version 1 connection pinned", async () => {
    const { store, tokens, endpoint } = await versionOneInstallation("https://evil.test/token")
    await expect(tokens.accessToken(VERSION_1_RECORD.id)).rejects.toThrow(
      `signed in at ${TOKEN_ENDPOINT}`,
    )
    expect(endpoint.urls).toEqual([])
    expect(store.get(VERSION_1_RECORD.id)?.status).toBe("error")
  })

  it("refuses a record with unknown keys", () => {
    const schema = CONNECTIONS_DOMAIN.tables.connections.valueSchema
    expect(schema.safeParse({ ...VERSION_1_RECORD, note: "x" }).success).toBe(false)
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const current = {
      ...shared,
      authority: { kind: "managed", reference: { bridgeUserId: "b-1" } },
    }
    expect(schema.safeParse(current).success).toBe(true)
    expect(schema.safeParse({ ...current, note: "x" }).success).toBe(false)
    const credential = {
      ...shared,
      provider: "notes",
      authority: {
        kind: "credential",
        server: "https://wiki.example.com",
        parameters: { workspace: "docs" },
      },
    }
    expect(schema.safeParse(credential).success).toBe(true)
    expect(
      schema.safeParse({ ...credential, authority: { ...credential.authority, key: "x" } }).success,
    ).toBe(false)
    expect(
      schema.safeParse({
        ...credential,
        authority: { ...credential.authority, server: `https://x.example/${"a".repeat(2048)}` },
      }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ ...credential, authority: { kind: "credential", server: "https://x" } })
        .success,
    ).toBe(false)
    for (const server of [
      "not a URL",
      "https://Wiki.example.com",
      "https://wiki.example.com/",
      "ftp://wiki.example.com",
    ]) {
      expect(
        schema.safeParse({ ...credential, authority: { ...credential.authority, server } }).success,
      ).toBe(false)
    }
    expect(
      schema.safeParse({
        ...credential,
        authority: { ...credential.authority, server: "http://10.0.0.5:3000/outline" },
      }).success,
    ).toBe(true)
  })

  it("opens version 2 records as they are, without writing them again", async () => {
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const oauth = {
      ...shared,
      authority: { kind: "oauth", issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
    }
    const managed = {
      ...shared,
      id: "conn-0c",
      provider: "proton",
      account: { subject: "user-ann", email: "ann@proton.test" },
      authority: { kind: "managed", reference: { bridgeUserId: "b-1" } },
    }
    const connections = memoryTable<StoredConnectionRecord>()
    const schema = CONNECTIONS_DOMAIN.tables.connections.valueSchema
    for (const record of [oauth, managed]) {
      connections.rows.set(record.id, schema.parse(record) as StoredConnectionRecord)
    }
    const writes: string[] = []
    const put = connections.put
    connections.put = async (key, value) => {
      writes.push(key)
      await put(key, value)
    }
    const store = await openConnectionStore({
      queue: writeQueue(),
      connections,
      grants: memoryTable<GrantRecord>(),
      clients: memoryTable<ClientRecord>(),
      pendingRemovals: memoryTable<RemovalRecord>(),
      workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
      now: () => 1,
    })
    expect(writes).toEqual([])
    expect(store.get(oauth.id)).toEqual(oauth)
    expect(store.get(managed.id)).toEqual(managed)
    expect(store.byAccount({ at: "provider", provider: "proton", subject: "user-ann" })?.id).toBe(
      managed.id,
    )
  })

  it("reads the status reason of an older record, kept as plain text, as English", async () => {
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const older = {
      ...shared,
      status: "needs-reauth",
      statusReason: "invalid_grant",
      authority: { kind: "oauth", issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
    }
    const schema = CONNECTIONS_DOMAIN.tables.connections.valueSchema
    expect(schema.safeParse(older).success).toBe(true)
    expect(schema.safeParse({ ...VERSION_1_RECORD, statusReason: "invalid_grant" }).success).toBe(
      true,
    )
    const localized = {
      ...older,
      statusReason: {
        en: "Notes did not accept the key",
        ja: "Notes がキーを受け付けませんでした",
      },
    }
    expect(schema.safeParse(localized).success).toBe(true)
    expect(schema.safeParse({ ...older, statusReason: { ja: "キー" } }).success).toBe(false)
    expect(schema.safeParse({ ...older, statusReason: { en: "x", de: "y" } }).success).toBe(false)
    const connections = memoryTable<StoredConnectionRecord>()
    connections.rows.set(older.id, schema.parse(older) as StoredConnectionRecord)
    const store = await openConnectionStore({
      queue: writeQueue(),
      connections,
      grants: memoryTable<GrantRecord>(),
      clients: memoryTable<ClientRecord>(),
      pendingRemovals: memoryTable<RemovalRecord>(),
      workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
      now: () => 1,
    })
    expect(store.get(older.id)?.statusReason).toEqual({ en: "invalid_grant" })
    expect(store.list()[0]?.statusReason).toEqual({ en: "invalid_grant" })
  })

  it("lists connections made at the same time in one order, whatever the table returns", () => {
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const record = (id: string) => ({
      ...shared,
      id,
      authority: { kind: "oauth" as const, issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
    })
    const listed = (ids: string[]) => {
      const connections = memoryTable<StoredConnectionRecord>()
      for (const id of ids) {
        connections.rows.set(
          id,
          CONNECTIONS_DOMAIN.tables.connections.valueSchema.parse(
            record(id),
          ) as StoredConnectionRecord,
        )
      }
      return createConnectionStore({
        queue: writeQueue(),
        connections,
        grants: memoryTable<GrantRecord>(),
        clients: memoryTable<ClientRecord>(),
        pendingRemovals: memoryTable<RemovalRecord>(),
        workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
        now: () => 1,
      })
        .list()
        .map((item) => item.id)
    }
    expect(listed(["conn-b", "conn-a"])).toEqual(["conn-a", "conn-b"])
    expect(listed(["conn-a", "conn-b"])).toEqual(["conn-a", "conn-b"])
  })

  it("reads a half-upgraded table, finishes it on the next start, and then writes nothing", async () => {
    const { grantedScopes: _, issuer: __, ...shared } = VERSION_1_RECORD
    const upgraded = {
      ...shared,
      id: "conn-0b",
      account: { subject: "1078", email: "bob@example.com" },
      authority: { kind: "oauth", issuer: TOKEN_ENDPOINT, grantedScopes: GMAIL_SCOPES },
    }
    const connections = memoryTable<StoredConnectionRecord>()
    const schema = CONNECTIONS_DOMAIN.tables.connections.valueSchema
    connections.rows.set(
      VERSION_1_RECORD.id,
      schema.parse(VERSION_1_RECORD) as StoredConnectionRecord,
    )
    connections.rows.set(upgraded.id, schema.parse(upgraded) as StoredConnectionRecord)
    const writes: string[] = []
    const put = connections.put
    connections.put = async (key, value) => {
      writes.push(key)
      await put(key, value)
    }
    const deps = {
      connections,
      grants: memoryTable<GrantRecord>(),
      clients: memoryTable<ClientRecord>(),
      pendingRemovals: memoryTable<RemovalRecord>(),
      workspaceConnectionGrants: memoryTable<WorkspaceConnectionGrantRecord>(),
      queue: writeQueue(),
      now: () => 1,
    }
    const before = createConnectionStore(deps)
    expect(before.list().map((record) => record.authority.kind)).toEqual(["oauth", "oauth"])
    expect(before.get(VERSION_1_RECORD.id)?.authority).toEqual({
      kind: "oauth",
      issuer: TOKEN_ENDPOINT,
      grantedScopes: GMAIL_SCOPES,
    })
    await openConnectionStore(deps)
    expect(writes).toEqual([VERSION_1_RECORD.id])
    expect(connections.rows.get(upgraded.id)).toEqual(upgraded)
    await openConnectionStore(deps)
    expect(writes).toEqual([VERSION_1_RECORD.id])
  })
})
