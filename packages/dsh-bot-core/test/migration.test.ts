import { describe, expect, it, vi } from "vitest"
import { isOpen } from "../src/host/approvals/action"
import { pendingListReply } from "../src/host/approvals/texts"
import { inboxEventKey } from "../src/host/inbox/domain"
import { brokerSetup } from "./approvals-support"
import { migrationHarness } from "./migration-support"

const oauthConnection = (over: Record<string, unknown> = {}) => ({
  id: "conn-google",
  provider: "google",
  services: ["gmail"],
  label: "Work",
  account: { subject: "sub-1", email: "work@example.test", displayName: "Work" },
  status: "active",
  authority: { kind: "oauth", issuer: "https://accounts.example.test", grantedScopes: ["gmail"] },
  createdAt: 10,
  authorizedAt: 20,
  ...over,
})

describe("the connector platform migration", () => {
  it("moves an entry, its overrides, its account and its sender policy", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.workspaceIds.add("w1")
    h.registerConnector("gmail", ["send"], ["mode"])
    h.registerOAuthProvider("google")
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: { mode: true },
      events: "notify",
      updatedAt: 10,
    })
    await h.tables.workspaceSettings.put("w1:gmail", {
      workspaceId: "w1",
      connectorId: "gmail",
      enabled: true,
      values: { mode: false },
      updatedAt: 20,
    })
    await h.tables.permissions.put("b1:gmail:send", {
      botId: "b1",
      connectorId: "gmail",
      tool: "send",
      permission: "ask",
      updatedAt: 11,
    })
    await h.tables.permissions.put("b1:gmail:send:conn-google", {
      botId: "b1",
      connectorId: "gmail",
      tool: "send",
      connectionId: "conn-google",
      permission: "disallow",
      updatedAt: 12,
    })
    await h.tables.connections.put("conn-google", oauthConnection())
    h.credentials.set("bot-core/connection-conn-google", {
      kind: "grant",
      payload: {
        version: 1,
        refreshToken: "rt",
        scopes: ["gmail"],
        subject: "sub-1",
        email: "work@example.test",
      },
    })
    await h.tables.grants.put("b1:conn-google", {
      botId: "b1",
      connectionId: "conn-google",
      assignedAt: 5,
    })
    await h.tables.senderPolicies.put("conn-google", {
      connectionId: "conn-google",
      unknown: "ask",
      rules: [
        {
          match: { kind: "address", value: "friend@example.test" },
          verdict: "allow",
          decidedAt: 7,
          origin: { kind: "web" },
        },
        {
          match: { kind: "domain", value: "example.test" },
          verdict: "deny",
          decidedAt: 9,
          origin: {
            kind: "channel",
            channelId: "discord",
            channelName: "general",
            person: "ann",
          },
        },
      ],
      updatedAt: 8,
    })

    const result = await h.run()

    expect(result).toMatchObject({ completed: true, removals: 0, heldMails: 0 })
    expect(h.mail.policies.get("conn-google")).toEqual({
      unknown: "ask",
      rules: [
        {
          match: { kind: "address", value: "friend@example.test" },
          verdict: "allow",
          decidedAt: 7,
          origin: { surface: "web" },
        },
        {
          match: { kind: "domain", value: "example.test" },
          verdict: "deny",
          decidedAt: 9,
          origin: { surface: "discord", who: "ann", place: "general" },
        },
      ],
    })
    expect(h.hub.accounts.connections()).toMatchObject([
      {
        id: "conn-google",
        provider: "google",
        method: "oauth",
        services: ["gmail"],
        label: "Work",
        account: { subject: "sub-1", email: "work@example.test", name: "Work" },
        status: "active",
        grantedScopes: ["gmail"],
      },
    ])
    expect(h.credentials.get("connector-hub/connection-conn-google")).toMatchObject({
      kind: "grant",
      payload: {
        version: 1,
        refreshToken: "rt",
        scopes: ["gmail"],
        subject: "sub-1",
        email: "work@example.test",
      },
    })
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    if (entry === undefined) throw new Error("no entry was imported")
    expect(entry).toMatchObject({
      source: { id: "catalog", input: { connector: "gmail" } },
      scope: { kind: "global" },
      base: { accounts: [], settings: {}, permissions: {} },
      initially: { bot: false, workspace: false },
      createdAt: 10,
    })
    expect(h.hub.entries.override({ kind: "bot", id: "b1" }, entry.id)).toEqual({
      enabled: true,
      settings: { mode: true },
      permissions: {
        send: { permission: "ask", accounts: { "conn-google": "disallow" } },
      },
      accounts: ["conn-google"],
    })
    expect(h.hub.entries.override({ kind: "workspace", id: "w1" }, entry.id)).toEqual({
      enabled: true,
      settings: { mode: false },
    })
    const botResolved = h.hub.entries
      .resolve({ kind: "bot", id: "b1" })
      .entries.find((item) => item.entry.id === entry.id)
    expect(botResolved?.entry.connector).toBe("gmail")
    expect(botResolved?.active).toBe(true)
    expect(h.tables.inboxDeliveries.get(JSON.stringify(["b1", entry.id]))).toBe("notify")
    expect(h.tables.marker.get("done")).toMatchObject({
      version: 1,
      counts: {
        removals: 0,
        heldMails: 0,
        byKind: {
          entry: { done: 1, skipped: 0, waiting: 0, pending: 0 },
          override: { done: 2, skipped: 0, waiting: 0, pending: 0 },
          client: { done: 0, skipped: 0, waiting: 0, pending: 0 },
          connection: { done: 1, skipped: 0, waiting: 0, pending: 0 },
          policy: { done: 1, skipped: 0, waiting: 0, pending: 0 },
          "bot-entry": { done: 0, skipped: 0, waiting: 0, pending: 0 },
          delivery: { done: 1, skipped: 0, waiting: 0, pending: 0 },
          inbox: { done: 0, skipped: 0, waiting: 0, pending: 0 },
          action: { done: 0, skipped: 0, waiting: 0, pending: 0 },
        },
      },
    })
    await h.dispose()
  })

  it("does nothing on a second run after the marker", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"])
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    const first = await h.run()
    expect(first.completed).toBe(true)
    const marker = h.tables.marker.get("done")
    h.registerConnector("outline", ["search"])
    await h.tables.settings.put("b1:outline", {
      botId: "b1",
      connectorId: "outline",
      enabled: true,
      values: {},
      updatedAt: 20,
    })
    const second = await h.run()
    expect(second.completed).toBe(true)
    expect(h.tables.marker.get("done")).toEqual(marker)
    expect(h.hub.entries.list()).toHaveLength(1)
    await h.dispose()
  })
})

describe("connection and client migration", () => {
  it("moves OAuth, managed, credential and secret accounts and the OAuth client", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"])
    h.registerConnector("outline", ["search"])
    h.registerOAuthProvider("google")
    h.registerManagedProvider("proton")
    h.registerCredentialProvider("outline", ["api-key"])
    h.registerSecretProvider("keys", ["token"])
    await h.tables.connections.put(
      "conn-google",
      oauthConnection({
        services: ["gmail"],
        statusReason: "the token expired",
      }),
    )
    await h.tables.connections.put("conn-outline", {
      id: "conn-outline",
      provider: "outline",
      services: ["outline"],
      label: "Outline",
      account: { subject: "sub-2" },
      status: "active",
      authority: {
        kind: "credential",
        server: "https://outline.example.test",
        parameters: {},
      },
      createdAt: 1,
      authorizedAt: 2,
    })
    await h.tables.connections.put("conn-proton", {
      id: "conn-proton",
      provider: "proton",
      services: ["gmail"],
      label: "Proton",
      account: { subject: "sub-3" },
      status: "active",
      authority: { kind: "managed", reference: { mailbox: "main" } },
      createdAt: 1,
      authorizedAt: 2,
    })
    await h.tables.connections.put("conn-secret", {
      id: "conn-secret",
      provider: "keys",
      services: ["gmail"],
      label: "Keys",
      account: { subject: "sub-4" },
      status: "active",
      authority: { kind: "secret" },
      createdAt: 1,
      authorizedAt: 2,
    })
    h.credentials.set("bot-core/connection-conn-google", {
      kind: "grant",
      payload: {
        version: 1,
        refreshToken: "rt",
        scopes: ["gmail"],
        subject: "sub-1",
      },
    })
    h.credentials.set("bot-core/credential-conn-outline", {
      kind: "grant",
      payload: { version: 1, secrets: { "api-key": "key-1" } },
    })
    h.credentials.set("bot-core/secret-conn-secret", {
      kind: "grant",
      payload: { version: 1, secrets: { token: "token-1" } },
    })
    await h.tables.clients.put("google", {
      provider: "google",
      clientId: "client-google",
      authMethod: "client_secret_post",
      updatedAt: 30,
    })
    h.credentials.set("bot-core/oauth-client-google", {
      kind: "grant",
      payload: { version: 1, clientSecret: "secret-google" },
    })

    const result = await h.run()

    expect(result.completed).toBe(true)
    const connections = h.hub.accounts.connections()
    expect(connections.find((connection) => connection.id === "conn-google")).toMatchObject({
      method: "oauth",
      grantedScopes: ["gmail"],
      statusReason: { en: "the token expired" },
    })
    expect(connections.find((connection) => connection.id === "conn-outline")).toMatchObject({
      method: "credential",
      server: "https://outline.example.test",
    })
    expect(connections.find((connection) => connection.id === "conn-proton")).toMatchObject({
      method: "managed",
    })
    expect(connections.find((connection) => connection.id === "conn-secret")).toMatchObject({
      method: "secret",
    })
    expect(h.credentials.get("connector-hub/connection-conn-google")).toMatchObject({
      payload: { refreshToken: "rt", scopes: ["gmail"], subject: "sub-1" },
    })
    expect(h.credentials.get("connector-hub/credential-conn-outline")).toMatchObject({
      payload: { secrets: { "api-key": "key-1" } },
    })
    expect(h.credentials.get("connector-hub/secret-conn-secret")).toMatchObject({
      payload: { secrets: { token: "token-1" } },
    })
    expect(h.credentials.get("connector-hub/oauth-client-google")).toMatchObject({
      payload: { clientSecret: "secret-google" },
    })
    const google = h.hub.accounts.providers().find((provider) => provider.id === "google")
    expect(google?.method).toMatchObject({
      kind: "oauth",
      client: { kind: "configured", clientId: "client-google", configured: true },
    })
    await h.dispose()
  })
})

describe("MCP and bot-owned connectors", () => {
  it("moves an MCP server and its bot override", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    await h.tables.mcpServers.put("my_server", {
      definition: {
        id: "my_server",
        name: "My Server",
        transport: { kind: "http", url: "https://mcp.example.test/server" },
        auth: { kind: "none" },
        sessions: "main",
        tools: [
          {
            mcpName: "read_thing",
            name: "read_thing",
            description: "Read a thing.",
            inputSchema: { type: "object" },
            annotations: { readOnlyHint: true },
          },
        ],
        state: "active",
      },
      carried: [],
      updatedAt: 50,
    })
    await h.tables.settings.put("b1:my_server", {
      botId: "b1",
      connectorId: "my_server",
      enabled: true,
      values: {},
      updatedAt: 51,
    })
    await h.tables.permissions.put("b1:my_server:read_thing", {
      botId: "b1",
      connectorId: "my_server",
      tool: "read_thing",
      permission: "ask",
      updatedAt: 52,
    })

    const result = await h.run()

    expect(result.completed).toBe(true)
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    if (entry === undefined) throw new Error("no MCP entry was imported")
    expect(entry.source).toMatchObject({
      id: "mcp",
      input: {
        id: "my_server",
        name: "My Server",
        transport: { kind: "http", url: "https://mcp.example.test/server" },
        auth: { kind: "none" },
        sessions: { bot: "main" },
      },
    })
    expect(h.hub.entries.override({ kind: "bot", id: "b1" }, entry.id)).toEqual({
      enabled: true,
      settings: {},
      permissions: { read_thing: { permission: "ask" } },
    })
    const resolved = h.hub.entries
      .resolve({ kind: "bot", id: "b1" })
      .entries.find((item) => item.entry.id === entry.id)
    expect(resolved?.entry.connector).toBe("my_server")
    expect(resolved?.active).toBe(true)
    await h.dispose()
  })

  it("adds desktop and browser entries for the bots that turned them on", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.botIds.add("b2")
    h.registerConnector("desktop", ["click"], ["quality"])
    h.registerConnector("browser", ["open"])
    await h.tables.settings.put("b1:desktop", {
      botId: "b1",
      connectorId: "desktop",
      enabled: true,
      values: { quality: true },
      updatedAt: 10,
    })
    await h.tables.permissions.put("b1:desktop:click", {
      botId: "b1",
      connectorId: "desktop",
      tool: "click",
      permission: "allow",
      updatedAt: 11,
    })
    await h.tables.settings.put("b1:browser", {
      botId: "b1",
      connectorId: "browser",
      enabled: true,
      values: {},
      updatedAt: 12,
    })
    await h.tables.settings.put("b2:desktop", {
      botId: "b2",
      connectorId: "desktop",
      enabled: false,
      values: {},
      updatedAt: 13,
    })
    await h.tables.settings.put("b2:browser", {
      botId: "b2",
      connectorId: "browser",
      enabled: false,
      values: {},
      updatedAt: 14,
    })

    const result = await h.run()

    expect(result.completed).toBe(true)
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => entry.scope)).toEqual([
      { kind: "target", target: { kind: "bot", id: "b1" } },
      { kind: "target", target: { kind: "bot", id: "b1" } },
    ])
    expect(entries.map((entry) => entry.source)).toEqual([
      { id: "catalog", input: { connector: "desktop" } },
      { id: "catalog", input: { connector: "browser" } },
    ])
    expect(entries[0]?.base).toMatchObject({
      accounts: [],
      settings: { quality: true },
      permissions: { click: "allow" },
    })
    const resolved = h.hub.entries.resolve({ kind: "bot", id: "b1" }).entries
    expect(resolved.map((item) => [item.entry.source, item.entry.connector, item.active])).toEqual([
      ["catalog", "desktop", true],
      ["catalog", "browser", true],
    ])
    expect(h.hub.entries.resolve({ kind: "bot", id: "b2" }).entries).toEqual([])
    const steps = [...h.tables.steps.entries()].map(([key, value]) => [key, value]) as [
      string,
      { state: string; reason?: { en: string } },
    ][]
    expect(steps.map(([key]) => key)).toEqual(
      expect.arrayContaining([
        "bot-entry:b1:desktop",
        "bot-entry:b1:browser",
        "bot-entry:b2:desktop",
        "bot-entry:b2:browser",
      ]),
    )
    expect(steps.find(([key]) => key === "bot-entry:b1:desktop")?.[1]).toMatchObject({
      state: "done",
    })
    expect(steps.find(([key]) => key === "bot-entry:b2:desktop")?.[1]).toMatchObject({
      state: "skipped",
    })
    await h.dispose()
  })
})

describe("records that cannot be copied", () => {
  it("skips records of bots and workspaces that no longer exist", async () => {
    const h = await migrationHarness()
    h.registerConnector("gmail", ["send"])
    await h.tables.settings.put("gone:gmail", {
      botId: "gone",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    await h.tables.workspaceSettings.put("gone:gmail", {
      workspaceId: "gone",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 11,
    })

    const result = await h.run()

    expect(result.completed).toBe(true)
    expect(h.hub.entries.list()).toHaveLength(1)
    const entries = [...h.tables.steps.entries()] as [
      string,
      { state: string; reason?: { en: string } },
    ][]
    expect(entries.find(([key]) => key === "override:bot:gone:gmail")?.[1]).toMatchObject({
      state: "skipped",
      reason: { en: 'the bot "gone" no longer exists' },
    })
    expect(entries.find(([key]) => key === "override:workspace:gone:gmail")?.[1]).toMatchObject({
      state: "skipped",
      reason: { en: 'the workspace "gone" no longer exists' },
    })
    await h.dispose()
  })

  it("skips a connector that no bot or workspace turned on", async () => {
    const h = await migrationHarness()
    h.registerConnector("gmail", ["send"])
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: false,
      values: { mode: true },
      updatedAt: 10,
    })
    const result = await h.run()
    expect(result.completed).toBe(true)
    expect(h.hub.entries.list()).toEqual([])
    const steps = [...h.tables.steps.entries()] as [
      string,
      { state: string; reason?: { en: string } },
    ][]
    expect(steps.find(([key]) => key === "entry:gmail")?.[1]).toMatchObject({
      state: "skipped",
      reason: { en: "no bot or workspace enabled this connector" },
    })
    await h.dispose()
  })
})

describe("resuming and waiting", () => {
  it("waits for a missing provider and finishes when it appears", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"])
    await h.tables.connections.put("conn-google", oauthConnection())
    h.credentials.set("bot-core/connection-conn-google", {
      kind: "grant",
      payload: { version: 1, refreshToken: "rt", scopes: ["gmail"], subject: "sub-1" },
    })
    const first = await h.run()
    expect(first.completed).toBe(false)
    expect(h.tables.marker.get("done")).toBeUndefined()
    const waiting = h.tables.steps.get("connection:conn-google") as {
      state: string
      reason?: { en: string }
    }
    expect(waiting.state).toBe("waiting")
    expect(waiting.reason?.en).toContain("google")
    const view = h.service().view("https://dsh.example.test")
    expect(view.done).toBe(false)
    expect(view.counts.connection.waiting).toBe(1)
    expect(view.steps.find((step) => step.key === "connection:conn-google")?.state).toBe("waiting")
    h.registerOAuthProvider("google")
    const second = await h.run()
    expect(second.completed).toBe(true)
    expect(h.tables.marker.get("done")).toBeDefined()
    expect(h.tables.steps.get("connection:conn-google")).toMatchObject({ state: "done" })
    await h.dispose()
  })

  it("waits for a missing connector definition", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    await h.tables.grants.put("b1:conn-google", {
      botId: "b1",
      connectionId: "conn-google",
      assignedAt: 1,
    })
    const first = await h.run()
    expect(first.completed).toBe(false)
    expect(h.tables.steps.get("entry:gmail")).toMatchObject({
      state: "waiting",
      reason: { en: 'the connector "gmail" is not installed' },
    })
    expect(h.tables.steps.get("override:bot:b1:gmail")).toMatchObject({
      state: "waiting",
      reason: { en: "waiting for the connector entry" },
    })
    h.registerConnector("gmail", ["send"])
    const second = await h.run()
    expect(second.completed).toBe(true)
    expect(h.tables.steps.get("entry:gmail")).toMatchObject({ state: "done" })
    await h.dispose()
  })

  it("continues after a crash between the platform import and the step marker", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"])
    h.registerConnector("outline", ["search"])
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    await h.tables.settings.put("b1:outline", {
      botId: "b1",
      connectorId: "outline",
      enabled: true,
      values: {},
      updatedAt: 11,
    })
    let stopped = false
    const flaky = {
      get: (key: string) => h.tables.steps.get(key),
      entries: () => h.tables.steps.entries(),
      delete: (key: string) => h.tables.steps.delete(key),
      put: async (_key: string, _value: unknown) => {
        if (stopped) throw new Error("the process stopped")
        stopped = true
        throw new Error("the process stopped before the step marker")
      },
    }
    await expect(h.runWithSteps(flaky)).rejects.toThrow("the process stopped")
    expect(h.hub.entries.list()).toHaveLength(1)
    expect(h.tables.marker.get("done")).toBeUndefined()
    const second = await h.run()
    expect(second.completed).toBe(true)
    expect(h.hub.entries.list()).toHaveLength(2)
    expect(h.tables.marker.get("done")).toBeDefined()
    expect(h.tables.steps.get("entry:gmail")).toMatchObject({
      state: "skipped",
      reason: { en: "the connector is already on the platform" },
    })
    expect(h.tables.steps.get("entry:outline")).toMatchObject({ state: "done" })
    await h.dispose()
  })
})

describe("inbox migration", () => {
  it("copies visible unread events and adds a gap event for each written stream", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"])
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    await h.tables.senderPolicies.put("conn-google", {
      connectionId: "conn-google",
      unknown: "ask",
      rules: [
        {
          match: { kind: "address", value: "friend@example.test" },
          verdict: "allow",
          decidedAt: 7,
          origin: { kind: "web" },
        },
        {
          match: { kind: "domain", value: "example.test" },
          verdict: "deny",
          decidedAt: 9,
          origin: {
            kind: "channel",
            channelId: "discord",
            channelName: "general",
            person: "ann",
          },
        },
      ],
      updatedAt: 8,
    })
    const event = (
      key: string,
      state: "new" | "notified" | "acked",
      sender: Record<string, unknown>,
    ) => ({
      id: `evt-${key}`,
      botId: "b1",
      connectorId: "gmail",
      connectionId: "conn-google",
      key,
      kind: "mail",
      occurredAt: 1,
      receivedAt: 2,
      summary: `summary ${key}`,
      ref: { key },
      own: false,
      gap: false,
      state,
      sender,
    })
    await h.tables.events.put(
      JSON.stringify(["b1", "gmail", "conn-google", "visible"]),
      event("visible", "new", {
        kind: "external",
        address: "friend@example.test",
        verified: true,
      }),
    )
    await h.tables.events.put(
      JSON.stringify(["b1", "gmail", "conn-google", "hidden"]),
      event("hidden", "new", { kind: "external", address: "other@example.test", verified: true }),
    )
    await h.tables.events.put(
      JSON.stringify(["b1", "gmail", "conn-google", "notified"]),
      event("notified", "notified", { kind: "self" }),
    )
    await h.tables.events.put(
      JSON.stringify(["b1", "gmail", "conn-google", "acked"]),
      event("acked", "acked", { kind: "self" }),
    )

    const result = await h.run()

    expect(result.completed).toBe(true)
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    if (entry === undefined) throw new Error("no entry was imported")
    const copiedVisible = h.tables.inboxEvents.get(
      inboxEventKey("b1", entry.id, "conn-google", "visible"),
    ) as { id: string; state: string; kind: string; summary: string } | undefined
    expect(copiedVisible).toMatchObject({
      id: "evt-visible",
      state: "new",
      kind: "mail",
      summary: "summary visible",
    })
    expect(
      h.tables.inboxEvents.get(inboxEventKey("b1", entry.id, "conn-google", "hidden")),
    ).toBeUndefined()
    expect(
      h.tables.inboxEvents.get(inboxEventKey("b1", entry.id, "conn-google", "acked")),
    ).toBeUndefined()
    expect(
      h.tables.inboxEvents.get(inboxEventKey("b1", entry.id, "conn-google", "notified")),
    ).toMatchObject({ state: "notified" })
    const gap = h.tables.inboxEvents.get(
      inboxEventKey("b1", entry.id, "conn-google", "gap:platform-migration"),
    ) as { kind: string; gap: boolean; state: string } | undefined
    expect(gap).toMatchObject({ kind: "gap", gap: true, state: "new" })
    expect(h.tables.steps.get("inbox:b1")).toMatchObject({ state: "done" })
    await h.dispose()
  })
})

describe("approval migration", () => {
  it("moves history, open approvals and a dropped approval", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"], [], {
      kind: "oauth",
      provider: "google",
      scopes: ["gmail"],
    })
    h.registerOAuthProvider("google")
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: {},
      updatedAt: 10,
    })
    await h.tables.connections.put("conn-google", oauthConnection())
    h.credentials.set("bot-core/connection-conn-google", {
      kind: "grant",
      payload: { version: 1, refreshToken: "rt", scopes: ["gmail"], subject: "sub-1" },
    })
    await h.tables.grants.put("b1:conn-google", {
      botId: "b1",
      connectionId: "conn-google",
      assignedAt: 5,
    })
    const now = h.now.value
    const decision = {
      decision: "approve" as const,
      origin: { kind: "web" as const },
      at: now - 800,
    }
    const base = {
      botId: "b1",
      connectorId: "gmail",
      tool: "send",
      args: { to: "friend@example.test" },
      preview: { title: "Send mail", fields: [] },
      sessionId: "main-1",
      createdAt: now - 1_000,
      expiresAt: now + 60_000,
    }
    const actions = [
      { ...base, id: "act-pending", connectionId: "conn-google", status: { state: "pending" } },
      {
        ...base,
        id: "act-approved",
        connectionId: "conn-google",
        status: { state: "approved", decision },
      },
      {
        ...base,
        id: "act-executing",
        connectionId: "conn-google",
        status: { state: "executing", decision, startedAt: now - 700 },
      },
      {
        ...base,
        id: "act-succeeded",
        connectionId: "conn-google",
        status: {
          state: "succeeded",
          decision,
          startedAt: now - 700,
          finishedAt: now - 600,
          result: { sent: true },
        },
      },
      {
        ...base,
        id: "act-rejected",
        connectionId: "conn-google",
        status: { state: "rejected", decision: { ...decision, decision: "reject" } },
      },
      {
        ...base,
        id: "act-expired",
        connectionId: "conn-google",
        createdAt: now - 1_000,
        expiresAt: now - 500,
        status: { state: "pending" },
      },
      {
        ...base,
        id: "act-dropped",
        connectionId: "conn-missing",
        status: { state: "pending" },
      },
    ]
    for (const action of actions) await h.tables.actions.put(action.id, action)
    h.setMainSession("b1", "main-1")
    const changes: string[] = []
    h.ledger.subscribe(({ action }) => changes.push(action.id))

    const result = await h.run()

    expect(result.completed).toBe(true)
    const byId = new Map(h.ledger.all().map((action) => [action.id, action]))
    const pending = byId.get("act-pending")
    expect(pending).toMatchObject({
      status: { state: "pending" },
      connectionId: "conn-google",
    })
    expect(pending?.token?.value).toBeTruthy()
    expect(pending?.entryId).toBeTruthy()
    const approved = byId.get("act-approved")
    expect(approved).toMatchObject({ status: { state: "approved", decision } })
    expect(approved?.token?.value).toBeTruthy()
    expect(byId.get("act-executing")).toMatchObject({
      status: { state: "interrupted", decision, startedAt: now - 700, finishedAt: now },
    })
    expect(byId.get("act-executing")?.token).toBeUndefined()
    expect(byId.get("act-succeeded")).toMatchObject({
      status: {
        state: "succeeded",
        decision,
        startedAt: now - 700,
        finishedAt: now - 600,
        result: { sent: true },
      },
    })
    expect(byId.get("act-succeeded")?.token).toBeUndefined()
    expect(byId.get("act-rejected")).toMatchObject({
      status: { state: "rejected", decision: { decision: "reject" } },
    })
    expect(byId.get("act-expired")).toMatchObject({
      status: { state: "expired", finishedAt: now - 500 },
    })
    const dropped = byId.get("act-dropped")
    expect(dropped?.status.state).toBe("dropped")
    expect(dropped?.token).toBeUndefined()
    if (dropped?.status.state === "dropped") {
      expect(dropped.status.reason).toContain(
        "Could not carry over this approval during the migration:",
      )
      expect(dropped.status.finishedAt).toBe(now)
    }
    expect(changes).not.toContain("act-succeeded")
    expect(changes).not.toContain("act-rejected")
    expect(changes).not.toContain("act-executing")
    expect(changes).toEqual(expect.arrayContaining(["act-pending", "act-approved", "act-dropped"]))
    const openIds = h.ledger
      .list("b1")
      .filter((action) => isOpen(action))
      .map((action) => action.id)
    expect([...openIds].sort()).toEqual(["act-approved", "act-pending"])
    expect(pendingListReply(h.ledger.list("b1").filter(isOpen)).text).not.toContain("act-dropped")
    await h.dispose()
  })
})

describe("the migration report", () => {
  it("counts Proton removals and held mails and shows the new OAuth redirect URI", async () => {
    const h = await migrationHarness()
    await h.tables.removals.put("removal-1", {
      connectionId: "conn-1",
      provider: "proton",
      subject: "sub-1",
      reference: { mailbox: "one" },
      label: "One",
      since: 1,
    })
    await h.tables.removals.put("removal-2", {
      connectionId: "conn-2",
      provider: "proton",
      subject: "sub-2",
      reference: { mailbox: "two" },
      label: "Two",
      since: 2,
    })
    const held = (key: string) => ({
      key,
      kind: "mail",
      occurredAt: 1,
      summary: "held",
      ref: null,
      sender: { kind: "anonymous" },
    })
    await h.tables.senderInquiries.put("inq-1", {
      id: "inq-1",
      connectionId: "conn-google",
      connectorId: "gmail",
      address: "one@example.test",
      held: [held("a"), held("b")],
      arrived: 1,
      createdAt: 1,
      updatedAt: 1,
      expiresAt: 10,
      status: { state: "pending" },
    })
    await h.tables.senderInquiries.put("inq-2", {
      id: "inq-2",
      connectionId: "conn-google",
      connectorId: "gmail",
      address: "two@example.test",
      held: [held("c")],
      arrived: 1,
      createdAt: 1,
      updatedAt: 1,
      expiresAt: 10,
      status: { state: "pending" },
    })
    const result = await h.run()
    expect(result).toMatchObject({ completed: true, removals: 2, heldMails: 3 })
    const service = h.service()
    const view = service.view("https://dsh.example.test")
    expect(view).toMatchObject({
      done: true,
      removals: 2,
      heldMails: 3,
      oauth: {
        callbackPath: "/connector-hub/oauth/callback",
        redirectUri: "https://dsh.example.test/connector-hub/oauth/callback",
      },
    })
    expect(view.counts.action).toEqual({ done: 0, skipped: 0, waiting: 0, pending: 0 })
    expect(() => service.view("https://dsh.example.test/path")).toThrow(
      "origin must be an http(s) origin without a path",
    )
    await h.dispose()
  })
})

describe("an installation that already used the platform", () => {
  it("keeps an existing global entry and writes only the missing overrides", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.registerConnector("gmail", ["send"], ["mode"])
    const added = await h.hub.entries.add({
      source: { id: "catalog", input: { connector: "gmail" } },
      scope: { kind: "global" },
      base: { accounts: [], settings: { mode: false }, permissions: {} },
      initially: { bot: true, workspace: false },
    })
    if (!added.ok) throw new Error("the test could not add the existing entry")
    await h.tables.settings.put("b1:gmail", {
      botId: "b1",
      connectorId: "gmail",
      enabled: true,
      values: { mode: true },
      updatedAt: 10,
    })
    const result = await h.run()
    expect(result.completed).toBe(true)
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: added.entry.id,
      base: { settings: { mode: false } },
      initially: { bot: true, workspace: false },
    })
    expect(h.hub.entries.override({ kind: "bot", id: "b1" }, added.entry.id)).toEqual({
      enabled: true,
      settings: { mode: true },
    })
    expect(h.tables.steps.get("entry:gmail")).toMatchObject({
      state: "skipped",
      entryId: added.entry.id,
      reason: { en: "the connector is already on the platform" },
    })
    expect(h.tables.steps.get("override:bot:b1:gmail")).toMatchObject({ state: "done" })
    await h.dispose()
  })

  it("does not overwrite an override the target already has", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.botIds.add("b2")
    h.registerConnector("gmail", ["send"], ["mode"])
    const added = await h.hub.entries.add({
      source: { id: "catalog", input: { connector: "gmail" } },
      scope: { kind: "global" },
      base: { accounts: [], settings: {}, permissions: {} },
      initially: { bot: false, workspace: false },
    })
    if (!added.ok) throw new Error("the test could not add the existing entry")
    const existingOverride = { enabled: false, settings: { mode: false } }
    const changed = await h.hub.entries.setOverride(
      { kind: "bot", id: "b1" },
      added.entry.id,
      existingOverride,
    )
    if (!changed.ok) throw new Error("the test could not set the existing override")
    for (const botId of ["b1", "b2"]) {
      await h.tables.settings.put(`${botId}:gmail`, {
        botId,
        connectorId: "gmail",
        enabled: true,
        values: { mode: true },
        updatedAt: 10,
      })
    }
    const result = await h.run()
    expect(result.completed).toBe(true)
    expect(h.hub.entries.override({ kind: "bot", id: "b1" }, added.entry.id)).toEqual(
      existingOverride,
    )
    expect(h.hub.entries.override({ kind: "bot", id: "b2" }, added.entry.id)).toEqual({
      enabled: true,
      settings: { mode: true },
    })
    expect(h.tables.steps.get("override:bot:b1:gmail")).toMatchObject({
      state: "skipped",
      reason: { en: "the target already has an override for this connector" },
    })
    expect(h.tables.steps.get("override:bot:b2:gmail")).toMatchObject({ state: "done" })
    await h.dispose()
  })

  it("creates target entries for the other users when the connector is already in a target place", async () => {
    const h = await migrationHarness()
    h.botIds.add("b1")
    h.botIds.add("b2")
    h.registerConnector("outline", ["search"], ["mode"])
    h.registerCredentialProvider("outline", ["api-key"])
    await h.tables.connections.put("conn-outline", {
      id: "conn-outline",
      provider: "outline",
      services: ["outline"],
      label: "Outline",
      account: { subject: "sub-outline" },
      status: "active",
      authority: {
        kind: "credential",
        server: "https://outline.example.test",
        parameters: {},
      },
      createdAt: 1,
      authorizedAt: 2,
    })
    h.credentials.set("bot-core/credential-conn-outline", {
      kind: "grant",
      payload: { version: 1, secrets: { "api-key": "key-1" } },
    })
    await h.tables.grants.put("b2:conn-outline", {
      botId: "b2",
      connectionId: "conn-outline",
      assignedAt: 5,
    })
    await h.tables.permissions.put("b2:outline:search", {
      botId: "b2",
      connectorId: "outline",
      tool: "search",
      permission: "allow",
      updatedAt: 6,
    })
    await h.tables.permissions.put("b2:outline:search:conn-outline", {
      botId: "b2",
      connectorId: "outline",
      tool: "search",
      connectionId: "conn-outline",
      permission: "disallow",
      updatedAt: 7,
    })
    const target = await h.hub.entries.add({
      source: { id: "catalog", input: { connector: "outline" } },
      scope: { kind: "target", target: { kind: "bot", id: "b1" } },
      base: { accounts: [], settings: { mode: false }, permissions: {} },
    })
    if (!target.ok) throw new Error("the test could not add the target entry")
    for (const botId of ["b1", "b2"]) {
      await h.tables.settings.put(`${botId}:outline`, {
        botId,
        connectorId: "outline",
        enabled: true,
        values: { mode: true },
        events: "notify",
        updatedAt: 10,
      })
    }
    const now = h.now.value
    await h.tables.actions.put("act-2", {
      id: "act-2",
      botId: "b2",
      connectorId: "outline",
      tool: "search",
      args: {},
      preview: { title: "Search", fields: [] },
      sessionId: "main-2",
      createdAt: now - 1_000,
      expiresAt: now + 60_000,
      status: { state: "pending" },
    })
    h.setMainSession("b2", "main-2")
    await h.tables.events.put(JSON.stringify(["b2", "outline", "conn-1", "key-1"]), {
      id: "evt-1",
      botId: "b2",
      connectorId: "outline",
      connectionId: "conn-1",
      key: "key-1",
      kind: "doc",
      occurredAt: 1,
      receivedAt: 2,
      summary: "Changed",
      ref: null,
      own: false,
      gap: false,
      state: "new",
      sender: { kind: "self" },
    })
    const result = await h.run()
    expect(result.completed).toBe(true)
    const entries = h.hub.entries.list()
    expect(entries).toHaveLength(2)
    const b1Entry = entries.find(
      (entry) =>
        entry.scope.kind === "target" &&
        entry.scope.target.kind === "bot" &&
        entry.scope.target.id === "b1",
    )
    const b2Entry = entries.find(
      (entry) =>
        entry.scope.kind === "target" &&
        entry.scope.target.kind === "bot" &&
        entry.scope.target.id === "b2",
    )
    expect(b1Entry?.id).toBe(target.entry.id)
    expect(b1Entry?.base).toMatchObject({ settings: { mode: false } })
    expect(b2Entry?.base).toMatchObject({
      accounts: ["conn-outline"],
      settings: { mode: true },
      permissions: { search: "allow" },
    })
    if (b2Entry === undefined) throw new Error("no entry was created for b2")
    expect(h.hub.entries.override({ kind: "bot", id: "b2" }, b2Entry.id)).toEqual({
      permissions: { search: { accounts: { "conn-outline": "disallow" } } },
    })
    expect(h.hub.entries.resolve({ kind: "bot", id: "b2" }).entries).toMatchObject([
      { entry: { id: b2Entry.id }, active: true, values: { accounts: ["conn-outline"] } },
    ])
    expect(h.tables.steps.get("entry:outline")).toMatchObject({
      state: "skipped",
      reason: { en: "the connector is already on the platform for bot/b1" },
    })
    expect(h.tables.steps.get("override:bot:b1:outline")).toMatchObject({
      state: "skipped",
      entryId: target.entry.id,
      reason: { en: "this bot already has its own outline entry" },
    })
    expect(h.tables.steps.get("override:bot:b2:outline")).toMatchObject({
      state: "done",
      entryId: b2Entry.id,
    })
    expect(h.tables.inboxDeliveries.get(JSON.stringify(["b1", target.entry.id]))).toBe("notify")
    expect(h.tables.inboxDeliveries.get(JSON.stringify(["b2", b2Entry.id]))).toBe("notify")
    expect(
      h.tables.inboxEvents.get(inboxEventKey("b2", b2Entry.id, "conn-1", "key-1")),
    ).toMatchObject({ id: "evt-1", state: "new" })
    const action = h.ledger.get("act-2")
    expect(action).toMatchObject({ entryId: b2Entry.id, status: { state: "pending" } })
    expect(action?.token?.value).toBeTruthy()
    await h.dispose()
  })
})

describe("approval migration sessions", () => {
  const legacyAction = (
    id: string,
    sessionId: string,
    now: number,
    status: unknown = { state: "pending" },
  ) => ({
    id,
    botId: "b1",
    connectorId: "probe",
    tool: "echo",
    args: {},
    preview: { title: "Echo", fields: [] },
    sessionId,
    createdAt: now - 1_000,
    expiresAt: now + 60_000,
    status,
  })

  it("runs migrated pending and approved approvals from the bot's Main session", async () => {
    const h = await migrationHarness()
    try {
      h.botIds.add("b1")
      h.registerConnector("probe", ["echo"], [], undefined, { bot: "bot" })
      await h.tables.settings.put("b1:probe", {
        botId: "b1",
        connectorId: "probe",
        enabled: true,
        values: {},
        updatedAt: 10,
      })
      const action = legacyAction("act-main", "main-1", h.now.value)
      const approvedDecision = {
        decision: "approve" as const,
        origin: { kind: "web" as const },
        at: h.now.value - 500,
      }
      const approved = legacyAction("act-approved", "main-1", h.now.value, {
        state: "approved",
        decision: approvedDecision,
      })
      await h.tables.actions.put(action.id, action)
      await h.tables.actions.put(approved.id, approved)
      h.setMainSession("b1", "main-1")

      const result = await h.run()

      expect(result.completed).toBe(true)
      const migrated = h.ledger.get("act-main")
      expect(migrated).toMatchObject({ status: { state: "pending" } })
      expect(h.ledger.get("act-approved")).toMatchObject({
        status: { state: "approved", decision: approvedDecision },
      })
      if (migrated?.token === undefined) throw new Error("the migrated approval has no token")
      const setup = brokerSetup({
        ledger: h.ledger,
        platform: { handle: () => h.botKind, readiness: h.hub.readiness },
      })
      try {
        await setup.broker.recover()
        await vi.waitFor(() => {
          const current = h.ledger.get("act-approved")
          if (current?.status.state !== "succeeded") {
            throw new Error(`the approved action is ${current?.status.state ?? "gone"}`)
          }
          return current
        })
        expect(h.ledger.get("act-main")?.status.state).toBe("pending")
        const decision = await setup.broker.recordDecision({
          botId: "b1",
          actionId: "act-main",
          decision: "approve",
          origin: { kind: "web" },
        })
        expect(decision.ok).toBe(true)
        await vi.waitFor(() => {
          const current = h.ledger.get("act-main")
          if (current?.status.state !== "succeeded") {
            throw new Error(`the action is ${current?.status.state ?? "gone"}`)
          }
          return current
        })
      } finally {
        setup.broker.dispose()
      }
    } finally {
      await h.dispose()
    }
  })

  it("drops a migrated approval whose session is no longer known", async () => {
    const h = await migrationHarness()
    try {
      h.botIds.add("b1")
      h.registerConnector("probe", ["echo"], [], undefined, { bot: "bot" })
      await h.tables.settings.put("b1:probe", {
        botId: "b1",
        connectorId: "probe",
        enabled: true,
        values: {},
        updatedAt: 10,
      })
      const action = legacyAction("act-gone", "gone-1", h.now.value)
      await h.tables.actions.put(action.id, action)

      const result = await h.run()

      expect(result.completed).toBe(true)
      const dropped = h.ledger.get("act-gone")
      expect(dropped?.token).toBeUndefined()
      expect(dropped?.status.state).toBe("dropped")
      if (dropped?.status.state === "dropped") {
        expect(dropped.status.reason).toContain(
          "Could not carry over this approval during the migration:",
        )
        expect(dropped.status.reason).toContain('"gone-1"')
        expect(dropped.status.reason).toContain('"b1"')
      }
    } finally {
      await h.dispose()
    }
  })
})
