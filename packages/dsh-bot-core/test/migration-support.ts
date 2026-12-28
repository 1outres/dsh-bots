import type {
  ConnectorAccountRule,
  ConnectorHub,
  CredentialField,
  Disposer,
  SessionClass,
  TargetKind,
  TargetKindHandle,
  TargetView,
} from "@loutres/dsh-connectors/contract"
import { defineConnector } from "@loutres/dsh-connectors/contract"
import type { MailImports, SenderPolicy } from "@loutres/dsh-connectors-default/mail-service"
import { APPROVALS_DOMAIN } from "../src/host/approvals/domain"
import { type ConnectorLedger, createConnectorLedger } from "../src/host/approvals/ledger"
import { EVENTS_DOMAIN as INBOX_EVENTS_DOMAIN } from "../src/host/inbox/domain"
import { MIGRATION_DOMAIN } from "../src/host/migration/domain"
import type { MigrationRunResult } from "../src/host/migration/engine"
import { runMigration } from "../src/host/migration/engine"
import {
  LEGACY_CONNECTIONS_DOMAIN,
  LEGACY_CONNECTORS_DOMAIN,
  LEGACY_EVENTS_DOMAIN,
  LEGACY_MCP_DOMAIN,
  LEGACY_SENDERS_DOMAIN,
} from "../src/host/migration/legacy/domains"
import { createMigrationService, type MigrationService } from "../src/host/migration/service"
import type { CredentialRecord, WriteTable } from "../src/host/migration/tables"
import { createStorageLifetime } from "../src/host/storage/lifetime"
import { BOT_SESSION_CLASSES, sessionClassOfSession } from "../src/host/target/sessions"
import {
  connectorHubFixture,
  type FixtureCredentials,
  type TestConnectorHub,
} from "./support/connector-hub"
import { memoryFacility } from "./support/storage-facility"

export interface TestTable {
  get(key: string): unknown
  entries(): Iterable<[string, unknown]>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<unknown>
}

interface TestDomain {
  table(name: string): TestTable
  close(): Promise<void>
}

interface HarnessTables {
  readonly connections: TestTable
  readonly grants: TestTable
  readonly workspaceGrants: TestTable
  readonly clients: TestTable
  readonly removals: TestTable
  readonly actions: TestTable
  readonly permissions: TestTable
  readonly workspacePermissions: TestTable
  readonly settings: TestTable
  readonly workspaceSettings: TestTable
  readonly senderPolicies: TestTable
  readonly senderInquiries: TestTable
  readonly events: TestTable
  readonly mcpServers: TestTable
  readonly steps: TestTable
  readonly marker: TestTable
  readonly approvals: TestTable
  readonly inboxEvents: TestTable
  readonly inboxDeliveries: TestTable
}

export interface MigrationHarness {
  readonly hub: ConnectorHub
  readonly tables: HarnessTables
  readonly credentials: Map<string, CredentialRecord>
  readonly botIds: Set<string>
  readonly workspaceIds: Set<string>
  readonly mail: {
    readonly policies: Map<string, SenderPolicy>
    readonly importPolicy: MailImports["importPolicy"]
  }
  readonly ledger: ConnectorLedger
  readonly botKind: TargetKindHandle
  readonly warnings: string[]
  readonly now: { value: number }
  registerConnector(
    id: string,
    tools?: readonly string[],
    settings?: readonly string[],
    accounts?: ConnectorAccountRule,
    sessions?: Readonly<Record<string, string>>,
  ): void
  registerOAuthProvider(id: string): void
  registerManagedProvider(id: string): void
  registerCredentialProvider(id: string, fields: readonly string[]): void
  registerSecretProvider(id: string, fields: readonly string[]): void
  service(): MigrationService
  setMainSession(botId: string, sessionId: string): void
  run(): Promise<MigrationRunResult>
  runWithSteps(steps: TestTable): Promise<MigrationRunResult>
  dispose(): Promise<void>
}

const event = async (): Promise<void> => {}

function memoryCredentials(records: Map<string, CredentialRecord>): FixtureCredentials {
  return {
    readRecord: async (key) => records.get(key),
    async modifyRecord(key, mutate) {
      const next = await mutate()
      if (next === undefined) records.delete(key)
      else records.set(key, next)
      return next
    },
    async deleteRecord(key) {
      records.delete(key)
    },
  }
}

function credentialFields(keys: readonly string[]): CredentialField[] {
  return keys.map((key) => ({
    key,
    kind: "secret",
    label: { en: key },
    maxLength: 4096,
  }))
}

function targetKind(
  id: "bot" | "workspace",
  targets: Set<string>,
  approval: TargetKind["approval"],
  sessionClasses: readonly SessionClass[],
): TargetKind {
  return {
    id,
    name: { en: id },
    ownsScope: true,
    surface: { kind: "self" },
    approval,
    sessionClasses,
    list(): readonly TargetView[] {
      return [...targets].map((target) => ({ kind: id, id: target, title: target }))
    },
    subscribe() {
      return () => {}
    },
    capabilities() {
      return {
        keys: [],
        open() {
          throw new Error("the test uses no capability")
        },
      }
    },
  }
}

export async function migrationHarness(): Promise<MigrationHarness> {
  const credentials = new Map<string, CredentialRecord>()
  const credentialService = memoryCredentials(credentials)
  const hubFixture: TestConnectorHub = await connectorHubFixture({ credentials: credentialService })
  const hub = hubFixture.hub
  const memory = memoryFacility()
  const open = <D>(spec: { readonly name: string }) => memory.open<D>(spec)
  const connectionsDomain = await open<TestDomain>(LEGACY_CONNECTIONS_DOMAIN)
  const connectorsDomain = await open<TestDomain>(LEGACY_CONNECTORS_DOMAIN)
  const sendersDomain = await open<TestDomain>(LEGACY_SENDERS_DOMAIN)
  const eventsDomain = await open<TestDomain>(LEGACY_EVENTS_DOMAIN)
  const approvalsDomain = await open<TestDomain>(APPROVALS_DOMAIN)
  const inboxDomain = await open<TestDomain>(INBOX_EVENTS_DOMAIN)
  const migrationDomain = await open<TestDomain>(MIGRATION_DOMAIN)
  const mcpDomain = await open<TestDomain>(LEGACY_MCP_DOMAIN)
  const tables: HarnessTables = {
    connections: connectionsDomain.table("connections"),
    grants: connectionsDomain.table("grants"),
    workspaceGrants: connectionsDomain.table("workspace_grants"),
    clients: connectionsDomain.table("clients"),
    removals: connectionsDomain.table("removals"),
    actions: connectorsDomain.table("actions"),
    permissions: connectorsDomain.table("permissions"),
    workspacePermissions: connectorsDomain.table("workspace_permissions"),
    settings: connectorsDomain.table("settings"),
    workspaceSettings: connectorsDomain.table("workspace_settings"),
    senderPolicies: sendersDomain.table("policies"),
    senderInquiries: sendersDomain.table("inquiries"),
    events: eventsDomain.table("events"),
    mcpServers: mcpDomain.table("servers"),
    steps: migrationDomain.table("steps"),
    marker: migrationDomain.table("marker"),
    approvals: approvalsDomain.table("actions"),
    inboxEvents: inboxDomain.table("events"),
    inboxDeliveries: inboxDomain.table("deliveries"),
  }
  const lifetime = createStorageLifetime()
  const warnings: string[] = []
  const warn = (message: string) => warnings.push(message)
  const ledger = createConnectorLedger({
    actions: tables.approvals as never,
    queue: lifetime.queue(),
    warn,
  })
  const botIds = new Set<string>()
  const workspaceIds = new Set<string>()
  const mainSessions = new Map<string, string>()
  const recordedSessions = new Map<string, string>()
  const sessionRecords = {
    isMain: (botId: string, sessionId: string) => mainSessions.get(botId) === sessionId,
    pastMain: () => false,
    isScheduleRun: () => false,
    botOfSession: (sessionId: string) => recordedSessions.get(sessionId),
  }
  const disposers: Disposer[] = []
  const botKind = hub.registerTargetKind(
    targetKind(
      "bot",
      botIds,
      {
        kind: "deferred",
        broker: {
          async submit() {
            return { kind: "refused", reason: "the test uses no approval broker" }
          },
        },
      },
      BOT_SESSION_CLASSES,
    ),
  )
  const workspaceKind = hub.registerTargetKind(
    targetKind("workspace", workspaceIds, { kind: "inline" }, [
      { id: "main", label: { en: "Main" } },
    ]),
  )
  disposers.push(
    () => botKind.dispose(),
    () => workspaceKind.dispose(),
  )
  const policies = new Map<string, SenderPolicy>()
  const mail = {
    policies,
    importPolicy: async (connectionId: string, policy: SenderPolicy) => {
      if (policies.has(connectionId)) {
        throw new Error(`account "${connectionId}" already has a sender policy`)
      }
      policies.set(connectionId, policy)
    },
  }
  const now = { value: Date.now() }
  const deps = {
    hub,
    openLegacy: async () => ({
      connections: tables.connections,
      grants: tables.grants,
      workspaceGrants: tables.workspaceGrants,
      clients: tables.clients,
      removals: tables.removals,
      actions: tables.actions,
      permissions: tables.permissions,
      workspacePermissions: tables.workspacePermissions,
      settings: tables.settings,
      workspaceSettings: tables.workspaceSettings,
      senderPolicies: tables.senderPolicies,
      senderInquiries: tables.senderInquiries,
      events: tables.events,
    }),
    openMcp: async () => tables.mcpServers,
    steps: tables.steps as WriteTable<never>,
    marker: tables.marker as WriteTable<never>,
    ledger,
    inboxEvents: tables.inboxEvents as WriteTable<never>,
    inboxDeliveries: tables.inboxDeliveries as WriteTable<never>,
    bots: { exists: (botId: string) => botIds.has(botId) },
    sessionClass: (botId: string, sessionId: string) =>
      sessionClassOfSession(
        { records: sessionRecords, liveKind: () => undefined },
        botId,
        sessionId,
      ),
    readCredential: () => (key: string) => credentialService.readRecord(key),
    mail: () => mail,
    now: () => now.value,
    warn,
  }
  return {
    hub,
    tables,
    credentials,
    botIds,
    workspaceIds,
    mail,
    ledger,
    botKind,
    warnings,
    now,
    registerConnector(id, tools = [], settings = [], accounts, sessions) {
      disposers.push(
        hub.registerConnector(
          defineConnector({
            id,
            name: { en: id },
            description: { en: `The ${id} connector.` },
            icon: { kind: "builtin", name: "book" },
            ...(accounts === undefined ? {} : { accounts }),
            ...(sessions === undefined ? {} : { sessions }),
            settings: settings.map((key) => ({
              key,
              kind: "toggle" as const,
              label: { en: key },
              agent: { note: "A test setting.", change: "free" as const },
              default: false,
            })),
            tools: tools.map((name) => ({
              name,
              description: `The ${name} tool.`,
              inputSchema: { type: "object" as const },
              permission: { default: "ask" as const },
              preview: () => ({ title: name, fields: [] }),
              execute: async () => ({}),
            })),
          }),
        ),
      )
    },
    registerOAuthProvider(id) {
      disposers.push(
        hub.registerProvider({
          id,
          name: id,
          kind: "oauth",
          identity: "named",
          client: { kind: "configured" },
          oauth: {
            authorizationEndpoint: "https://example.test/authorize",
            tokenEndpoint: "https://example.test/token",
            identityScopes: [],
          },
        }),
      )
    },
    registerManagedProvider(id) {
      disposers.push(
        hub.registerProvider({
          id,
          name: id,
          kind: "managed",
          readiness: { read: () => ({ state: "ready" }), subscribe: () => () => {} },
          signIn: {
            begin: async () => {
              throw new Error("the test uses no managed sign in")
            },
          },
          accounts: { read: () => ({ kind: "missing" }), subscribe: () => () => {} },
          open: async () => ({ ok: false, reason: "the test uses no managed account" }),
          remove: async () => ({ removed: false, reason: "the test uses no managed account" }),
        }),
      )
    },
    registerCredentialProvider(id, keys) {
      disposers.push(
        hub.registerProvider({
          id,
          name: id,
          kind: "credential",
          identity: "named",
          server: { kind: "fixed", url: "https://example.test" },
          fields: credentialFields(keys),
          http: {
            secret: keys[0] ?? "api-key",
            authorization: { kind: "bearer" },
            rejected: [401],
          },
          verify: async () => ({ ok: true }),
          open: () => ({}) as never,
        }),
      )
    },
    registerSecretProvider(id, keys) {
      disposers.push(
        hub.registerProvider({
          id,
          name: id,
          kind: "secret",
          identity: "named",
          fields: credentialFields(keys),
          open: () => ({}) as never,
        }),
      )
    },
    service() {
      return createMigrationService({
        engine: deps as never,
        steps: tables.steps as never,
        marker: tables.marker as never,
        warn,
      })
    },
    setMainSession(botId, sessionId) {
      mainSessions.set(botId, sessionId)
      recordedSessions.set(sessionId, botId)
    },
    run() {
      return runMigration(deps as never, event)
    },
    runWithSteps(steps) {
      return runMigration({ ...deps, steps: steps as never } as never, event)
    },
    async dispose() {
      for (const dispose of [...disposers].reverse()) await dispose()
      await hubFixture.dispose()
      await lifetime.close()
    },
  }
}
