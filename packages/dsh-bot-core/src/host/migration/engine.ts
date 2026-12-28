import type {
  ConnectorEntry,
  ConnectorHub,
  ConnectorImports,
  ConnectorText,
  EntryImportRefusal,
  EntryValues,
  ImportedEntry,
  ImportedPendingCall,
  PendingCallImportResult,
  Permission,
  TargetOverride,
  TargetRef,
} from "@loutres/dsh-connectors/contract"
import type { MailImports } from "@loutres/dsh-connectors-default/mail-service"
import type { ConnectorAction } from "../../shared/approvals"
import type { ConnectorEventDelivery } from "../../shared/inbox"
import { MIGRATION_STEP_KINDS, type MigrationCounts, migrationKindOf } from "../../shared/migration"
import { canonicalJson } from "../approvals/action"
import type { ConnectorLedger } from "../approvals/ledger"
import type { InboxEventRecord } from "../inbox/domain"
import { inboxDeliveryKey, inboxEventKey } from "../inbox/domain"
import type { BotSessionClass } from "../target/sessions"
import { MIGRATION_MARKER_KEY, type MigrationMarker, type MigrationStepRecord } from "./domain"
import type {
  LegacyActionRecord,
  LegacyEventRecord,
  LegacySenderPolicyRecord,
} from "./legacy/domains"
import { type LegacyTableSet, readLegacyMcpServers, readLegacySnapshot } from "./legacy/read"
import { LEGACY_SCREENED_CONNECTORS, legacySenderVisible } from "./legacy/senders"
import {
  accountsForConnector,
  catalogImportedEntry,
  clientImportOf,
  connectionImportOf,
  isLegacySpecialConnector,
  type LegacySubject,
  mcpImportedEntry,
  overrideIsEmpty,
  overrideOf,
  policyImportOf,
  subjectRef,
} from "./mapping"
import type { ReadCredential, ReadTable, WriteTable } from "./tables"

export interface MigrationDeps {
  readonly hub: ConnectorHub
  readonly openLegacy: () => Promise<LegacyTableSet>
  readonly openMcp: () => Promise<ReadTable>
  readonly steps: WriteTable<MigrationStepRecord>
  readonly marker: WriteTable<MigrationMarker>
  readonly ledger: Pick<ConnectorLedger, "get" | "create" | "adopt">
  readonly inboxEvents: WriteTable<InboxEventRecord>
  readonly inboxDeliveries: WriteTable<ConnectorEventDelivery>
  readonly bots: { exists(botId: string): boolean }
  readonly sessionClass: (botId: string, sessionId: string) => BotSessionClass | undefined
  readonly readCredential: () => ReadCredential | undefined
  readonly mail: () => MailImports | undefined
  readonly now: () => number
  readonly warn: (message: string) => void
}

export interface MigrationRunResult {
  readonly completed: boolean
  readonly removals: number
  readonly heldMails: number
  readonly counts: MigrationCounts
}

const text = (en: string): ConnectorText => ({ en })

const sameText = (left: ConnectorText | undefined, right: ConnectorText | undefined): boolean =>
  left?.en === right?.en && left?.ja === right?.ja

const sameStep = (left: MigrationStepRecord, right: Omit<MigrationStepRecord, "at">): boolean =>
  left.state === right.state &&
  left.entryId === right.entryId &&
  sameText(left.reason, right.reason)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

interface StepWriter {
  get(key: string): MigrationStepRecord | undefined
  set(key: string, record: Omit<MigrationStepRecord, "at">): Promise<void>
}

function createStepWriter(deps: MigrationDeps, changed: () => void): StepWriter {
  return {
    get: (key) => deps.steps.get(key),
    async set(key, record) {
      const current = deps.steps.get(key)
      if (current !== undefined && sameStep(current, record)) return
      await deps.steps.put(key, { ...record, at: deps.now() })
      changed()
    },
  }
}

const entryRefusalText = (refusal: EntryImportRefusal): ConnectorText => {
  switch (refusal.kind) {
    case "duplicate":
      return text(
        refusal.targets.length === 0
          ? "the connector is already on the platform"
          : `the connector is already on the platform for ${refusal.targets
              .map((target) => `${target.kind}/${target.id}`)
              .join(", ")}`,
      )
    case "source-missing":
      return text(`the source "${refusal.source}" is not registered`)
    case "invalid-input":
      return refusal.problem
    case "invalid-state":
      return refusal.problem
    case "invalid-values":
      return refusal.problem
    case "invalid-override":
      return refusal.problem
    case "override-target":
      return refusal.reason
    case "scope":
      return refusal.reason
    case "not-found":
      return text(`the entry "${refusal.entry}" is not known`)
  }
}

const connectionRefusalText = (refusal: {
  readonly kind: string
  readonly [key: string]: unknown
}): ConnectorText => {
  switch (refusal.kind) {
    case "id-exists":
      return text(`the platform already has an account "${String(refusal.id)}"`)
    case "provider-missing":
      return text(`the provider "${String(refusal.provider)}" is not registered yet`)
    case "provider-kind":
      return text(
        `the provider "${String(refusal.provider)}" is a ${String(refusal.registered)} provider, not ${String(refusal.imported)}`,
      )
    case "invalid":
      return (refusal.problem as ConnectorText | undefined) ?? text("the account is not valid")
    default:
      return text(`the platform refused the import (${refusal.kind})`)
  }
}

const clientRefusalText = (refusal: {
  readonly kind: string
  readonly [key: string]: unknown
}): ConnectorText => {
  switch (refusal.kind) {
    case "client-exists":
      return text(`the platform already has an OAuth client for "${String(refusal.provider)}"`)
    case "provider-missing":
      return text(`the provider "${String(refusal.provider)}" is not registered yet`)
    case "provider-kind":
      return text(`the provider "${String(refusal.provider)}" does not sign in with OAuth`)
    case "invalid":
      return (refusal.problem as ConnectorText | undefined) ?? text("the OAuth client is not valid")
    default:
      return text(`the platform refused the import (${refusal.kind})`)
  }
}

const entryInput = (entry: ConnectorEntry, catalog: boolean): { readonly connector?: string } => {
  if (catalog) {
    if (entry.source.id !== "catalog") return {}
    const input = entry.source.input
    return typeof input === "object" && input !== null && !Array.isArray(input)
      ? { connector: (input as { readonly connector?: unknown }).connector as string | undefined }
      : {}
  }
  if (entry.source.id !== "mcp") return {}
  const input = entry.source.input
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? { connector: (input as { readonly id?: unknown }).id as string | undefined }
    : {}
}

const findGlobalEntry = (
  hub: ConnectorHub,
  connectorId: string,
  mcp: boolean,
): ConnectorEntry | undefined =>
  hub.entries
    .list()
    .find(
      (entry) => entry.scope.kind === "global" && entryInput(entry, !mcp).connector === connectorId,
    )

const findTargetEntry = (
  hub: ConnectorHub,
  target: TargetRef,
  connectorId: string,
  mcp: boolean,
): ConnectorEntry | undefined =>
  hub.entries
    .list()
    .find(
      (entry) =>
        entry.scope.kind === "target" &&
        entry.scope.target.kind === target.kind &&
        entry.scope.target.id === target.id &&
        entryInput(entry, !mcp).connector === connectorId,
    )

const findEntryIdForBot = (
  hub: ConnectorHub,
  botId: string,
  connectorId: string,
): string | undefined => {
  let resolved: ReturnType<ConnectorHub["entries"]["resolve"]>
  try {
    resolved = hub.entries.resolve({ kind: "bot", id: botId })
  } catch {
    return undefined
  }
  const matches = resolved.entries.filter((item) => item.entry.connector === connectorId)
  const targetEntry = matches.find(
    (item) =>
      item.entry.scope.kind === "target" &&
      item.entry.scope.target.kind === "bot" &&
      item.entry.scope.target.id === botId,
  )
  const globalEntry = matches.find((item) => item.entry.scope.kind === "global")
  return (targetEntry ?? globalEntry ?? matches[0])?.entry.id
}

const MIGRATION_GAP_TEXT =
  "Events that arrived while DeepSeek Harness moved its connectors to the platform may be missing."

const gapKeyOf = "gap:platform-migration"

const actionDroppedReason = (reason: ConnectorText): string =>
  `Could not carry over this approval during the migration: ${reason.en}`

interface EntryInfo {
  readonly state: MigrationStepRecord["state"] | "missing"
  readonly entryId?: string
  readonly reason?: ConnectorText
}

function entryInfoOf(steps: StepWriter, connectorId: string): EntryInfo {
  if (isLegacySpecialConnector(connectorId)) return { state: "missing" }
  const record = steps.get(`entry:${connectorId}`)
  if (record === undefined) return { state: "missing" }
  return {
    state: record.state,
    ...(record.entryId === undefined ? {} : { entryId: record.entryId }),
    ...(record.reason === undefined ? {} : { reason: record.reason }),
  }
}

function botEntryInfoOf(steps: StepWriter, botId: string, connectorId: string): EntryInfo {
  const record = steps.get(`bot-entry:${botId}:${connectorId}`)
  if (record === undefined) return { state: "missing" }
  return {
    state: record.state,
    ...(record.entryId === undefined ? {} : { entryId: record.entryId }),
  }
}

function botConnectorEntryInfo(
  steps: StepWriter,
  botId: string,
  connectorId: string,
  _mcp: boolean,
): EntryInfo {
  if (isLegacySpecialConnector(connectorId)) {
    return botEntryInfoOf(steps, botId, connectorId)
  }
  const global = entryInfoOf(steps, connectorId)
  if (global.state === "waiting" || global.entryId !== undefined) return global
  const local = steps.get(`override:bot:${botId}:${connectorId}`)
  if (local === undefined) return global
  return {
    state: local.state,
    ...(local.entryId === undefined ? {} : { entryId: local.entryId }),
  }
}

export async function runMigration(
  deps: MigrationDeps,
  changed: () => void,
): Promise<MigrationRunResult> {
  const marker = deps.marker.get(MIGRATION_MARKER_KEY)
  if (marker !== undefined) {
    return {
      completed: true,
      removals: marker.counts.removals,
      heldMails: marker.counts.heldMails,
      counts: marker.counts.byKind,
    }
  }
  const snapshot = await readLegacySnapshot(await deps.openLegacy())
  const mcpServers = await readLegacyMcpServers(await deps.openMcp())
  const removals = snapshot.removals.length
  const heldMails = snapshot.senderInquiries.reduce(
    (count, inquiry) => count + inquiry.held.length,
    0,
  )
  const steps = createStepWriter(deps, changed)
  const expected = new Set<string>()
  const mcpIds = new Set(mcpServers.keys())
  const now = () => deps.now()

  const writeWaiting = async (key: string, reason: ConnectorText) => {
    expected.add(key)
    await steps.set(key, { state: "waiting", reason })
  }
  const writeSkipped = async (key: string, reason: ConnectorText, entryId?: string) => {
    expected.add(key)
    await steps.set(key, {
      state: "skipped",
      reason,
      ...(entryId === undefined ? {} : { entryId }),
    })
  }
  const writeDone = async (key: string, entryId?: string) => {
    expected.add(key)
    await steps.set(key, { state: "done", ...(entryId === undefined ? {} : { entryId }) })
  }

  const policyList = [...snapshot.senderPolicies].sort((left, right) =>
    left.connectionId < right.connectionId ? -1 : left.connectionId > right.connectionId ? 1 : 0,
  )
  for (const policy of policyList) {
    const key = `policy:${policy.connectionId}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    const mail = deps.mail()
    if (mail === undefined) {
      await writeWaiting(key, text("the mail service is not ready"))
      continue
    }
    try {
      await mail.importPolicy(policy.connectionId, policyImportOf(policy))
      await writeDone(key)
    } catch (error) {
      const message = messageOf(error)
      if (message.includes("already has a sender policy")) {
        await writeSkipped(key, text("the account already has a sender policy on the platform"))
      } else {
        await writeSkipped(key, text(`the mail service refused the sender policy: ${message}`))
      }
    }
  }

  const grantConnectors = new Set<string>()
  const providerConnector = (provider: string): string | undefined => {
    for (const id of mcpIds) {
      if (provider === `mcp-${id.replaceAll("_", "-")}`) return id
    }
    return undefined
  }
  for (const connection of snapshot.connections) {
    for (const service of connection.services) grantConnectors.add(service)
    const fromProvider = providerConnector(connection.provider)
    if (fromProvider !== undefined) grantConnectors.add(fromProvider)
  }
  const connectorIds = new Set([
    ...snapshot.settings.map((record) => record.connectorId),
    ...snapshot.workspaceSettings.map((record) => record.connectorId),
    ...snapshot.permissions.map((record) => record.connectorId),
    ...snapshot.workspacePermissions.map((record) => record.connectorId),
    ...grantConnectors,
    ...mcpIds,
  ])

  const enabledConnector = (connectorId: string) =>
    snapshot.settings.some((record) => record.connectorId === connectorId && record.enabled) ||
    snapshot.workspaceSettings.some(
      (record) => record.connectorId === connectorId && record.enabled,
    )

  const sources = () => deps.hub.sources()
  const hasSource = (id: string) => sources().some((source) => source.id === id)
  const hasConnector = (id: string) => deps.hub.catalog().some((item) => item.id === id)

  const importEntry = async (key: string, imported: ImportedEntry, connectorId: string) => {
    const result = await deps.hub.imports.entry(imported)
    if (result.ok) {
      await writeDone(key, result.entry.id)
      return
    }
    if (result.refusal.kind === "source-missing") {
      await writeWaiting(key, entryRefusalText(result.refusal))
      return
    }
    if (result.refusal.kind === "duplicate") {
      const mcp = imported.source.id === "mcp"
      const existing = findGlobalEntry(deps.hub, connectorId, mcp)
      if (existing !== undefined) {
        await writeSkipped(
          key,
          text(
            result.refusal.targets.length === 0
              ? "the connector is already on the platform"
              : "the connector is already on the platform; some targets already have their own entry",
          ),
          existing.id,
        )
        return
      }
      await writeSkipped(key, entryRefusalText(result.refusal))
      return
    }
    await writeSkipped(key, entryRefusalText(result.refusal))
  }

  for (const connectorId of [...connectorIds].sort()) {
    if (isLegacySpecialConnector(connectorId)) continue
    const key = `entry:${connectorId}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    if (mcpIds.has(connectorId)) {
      if (!hasSource("mcp")) {
        await writeWaiting(key, text("the MCP source is not registered"))
        continue
      }
      const server = mcpServers.get(connectorId)
      if (server === undefined) {
        await writeSkipped(key, text("the MCP server record is missing"))
        continue
      }
      await importEntry(key, mcpImportedEntry(server), connectorId)
      continue
    }
    if (!enabledConnector(connectorId)) {
      await writeSkipped(key, text("no bot or workspace enabled this connector"))
      continue
    }
    if (!hasSource("catalog")) {
      await writeWaiting(key, text("the catalog source is not registered"))
      continue
    }
    if (!hasConnector(connectorId)) {
      await writeWaiting(key, text(`the connector "${connectorId}" is not installed`))
      continue
    }
    const records = {
      bots: snapshot.settings.filter((record) => record.connectorId === connectorId),
      workspaces: snapshot.workspaceSettings.filter((record) => record.connectorId === connectorId),
    }
    await importEntry(key, catalogImportedEntry(connectorId, records), connectorId)
  }

  const subjectsForConnector = (connectorId: string, mcp: boolean): LegacySubject[] => {
    const subjects = new Map<string, LegacySubject>()
    const add = (subject: LegacySubject) => {
      subjects.set(`${subject.kind}:${subject.id}`, subject)
    }
    for (const record of snapshot.settings) {
      if (record.connectorId === connectorId) add({ kind: "bot", id: record.botId })
    }
    for (const record of snapshot.permissions) {
      if (record.connectorId === connectorId) add({ kind: "bot", id: record.botId })
    }
    for (const record of snapshot.workspaceSettings) {
      if (record.connectorId === connectorId) add({ kind: "workspace", id: record.workspaceId })
    }
    for (const record of snapshot.workspacePermissions) {
      if (record.connectorId === connectorId) add({ kind: "workspace", id: record.workspaceId })
    }
    for (const grant of snapshot.grants) {
      const subject = { kind: "bot", id: grant.botId } as const
      if (accountsForConnector(snapshot, subject, connectorId, mcp).includes(grant.connectionId)) {
        add(subject)
      }
    }
    for (const grant of snapshot.workspaceGrants) {
      const subject = { kind: "workspace", id: grant.workspaceId } as const
      if (accountsForConnector(snapshot, subject, connectorId, mcp).includes(grant.connectionId)) {
        add(subject)
      }
    }
    return [...subjects.values()].sort((left, right) =>
      left.kind === right.kind
        ? left.id < right.id
          ? -1
          : left.id > right.id
            ? 1
            : 0
        : left.kind < right.kind
          ? -1
          : 1,
    )
  }

  const targetListed = (subject: LegacySubject) =>
    deps.hub.targets().some((target) => target.kind === subject.kind && target.id === subject.id)

  const settingsOf = (subject: LegacySubject, connectorId: string) =>
    subject.kind === "bot"
      ? snapshot.settings.find(
          (record) => record.botId === subject.id && record.connectorId === connectorId,
        )
      : snapshot.workspaceSettings.find(
          (record) => record.workspaceId === subject.id && record.connectorId === connectorId,
        )

  const permissionsOf = (subject: LegacySubject, connectorId: string) =>
    subject.kind === "bot"
      ? snapshot.permissions.filter(
          (record) => record.botId === subject.id && record.connectorId === connectorId,
        )
      : snapshot.workspacePermissions.filter(
          (record) => record.workspaceId === subject.id && record.connectorId === connectorId,
        )

  const targetEntryDataOf = (
    subject: LegacySubject,
    connectorId: string,
    mcp: boolean,
  ):
    | {
        readonly ok: true
        readonly base: EntryValues
        readonly override: TargetOverride | undefined
        readonly createdAt: number
      }
    | { readonly ok: false; readonly reason: ConnectorText } => {
    const settings = settingsOf(subject, connectorId)
    const permissionRecords = permissionsOf(subject, connectorId)
    const accounts = accountsForConnector(snapshot, subject, connectorId, mcp)
    const enabled = settings?.enabled === true
    const configured = permissionRecords.length > 0 || accounts.length > 0
    if (!enabled && !configured) {
      return { ok: false, reason: text("the connector was off for this user") }
    }
    const permissions: Record<string, Permission> = {}
    const accountPermissions: Record<string, Record<string, Permission>> = {}
    for (const record of permissionRecords) {
      if (record.connectionId === undefined) {
        permissions[record.tool] = record.permission
      } else {
        accountPermissions[record.tool] = {
          ...accountPermissions[record.tool],
          [record.connectionId]: record.permission,
        }
      }
    }
    const override: TargetOverride | undefined =
      Object.keys(accountPermissions).length === 0
        ? undefined
        : {
            permissions: Object.fromEntries(
              Object.entries(accountPermissions).map(([tool, map]) => [tool, { accounts: map }]),
            ),
          }
    const times: number[] = []
    if (settings !== undefined) times.push(settings.updatedAt)
    for (const record of permissionRecords) times.push(record.updatedAt)
    if (subject.kind === "bot") {
      for (const grant of snapshot.grants) {
        if (grant.botId === subject.id && accounts.includes(grant.connectionId)) {
          times.push(grant.assignedAt)
        }
      }
    } else {
      for (const grant of snapshot.workspaceGrants) {
        if (grant.workspaceId === subject.id && accounts.includes(grant.connectionId)) {
          times.push(grant.assignedAt)
        }
      }
    }
    return {
      ok: true,
      base: {
        accounts: [...accounts],
        settings: settings === undefined ? {} : { ...settings.values },
        permissions,
      },
      override,
      createdAt: times.length === 0 ? now() : Math.min(...times),
    }
  }

  for (const connectorId of [...connectorIds].sort()) {
    if (isLegacySpecialConnector(connectorId)) continue
    const mcp = mcpIds.has(connectorId)
    const entry = entryInfoOf(steps, connectorId)
    const targetScopeMode =
      entry.state === "skipped" &&
      entry.entryId === undefined &&
      entry.reason?.en.startsWith("the connector is already on the platform for") === true
    const subjects = subjectsForConnector(connectorId, mcp)
    for (const subject of subjects) {
      const key = `override:${subject.kind}:${subject.id}:${connectorId}`
      expected.add(key)
      const current = steps.get(key)
      if (current?.state === "done" || current?.state === "skipped") continue
      if (entry.state === "waiting") {
        await writeWaiting(key, text("waiting for the connector entry"))
        continue
      }
      if (!targetListed(subject)) {
        await writeSkipped(
          key,
          text(
            subject.kind === "bot"
              ? `the bot "${subject.id}" no longer exists`
              : `the workspace "${subject.id}" no longer exists`,
          ),
        )
        continue
      }
      const subjectTarget = subjectRef(subject)
      if (targetScopeMode) {
        const existing = findTargetEntry(deps.hub, subjectTarget, connectorId, mcp)
        if (existing !== undefined) {
          await writeSkipped(
            key,
            text(`this ${subject.kind} already has its own ${connectorId} entry`),
            existing.id,
          )
          continue
        }
        const data = targetEntryDataOf(subject, connectorId, mcp)
        if (!data.ok) {
          await writeSkipped(key, data.reason)
          continue
        }
        let imported: ImportedEntry
        if (mcp) {
          const server = mcpServers.get(connectorId)
          if (server === undefined) {
            await writeSkipped(key, text("the MCP server record is missing"))
            continue
          }
          const template = mcpImportedEntry(server)
          imported = {
            source: template.source,
            ...(template.state === undefined ? {} : { state: template.state }),
            scope: { kind: "target", target: subjectTarget },
            base: data.base,
            createdAt: data.createdAt,
          }
        } else {
          imported = {
            source: { id: "catalog", input: { connector: connectorId } },
            scope: { kind: "target", target: subjectTarget },
            base: data.base,
            createdAt: data.createdAt,
          }
        }
        const result = await deps.hub.imports.entry(imported)
        if (result.ok) {
          if (data.override === undefined) {
            await writeDone(key, result.entry.id)
          } else {
            const overridden = await deps.hub.entries.setOverride(
              subjectTarget,
              result.entry.id,
              data.override,
            )
            if (overridden.ok) await writeDone(key, result.entry.id)
            else await writeSkipped(key, overrideRefusalText(overridden.refusal), result.entry.id)
          }
          continue
        }
        if (result.refusal.kind === "duplicate") {
          const own = findTargetEntry(deps.hub, subjectTarget, connectorId, mcp)
          if (own !== undefined) {
            await writeSkipped(
              key,
              text(`this ${subject.kind} already has its own ${connectorId} entry`),
              own.id,
            )
          } else {
            await writeSkipped(key, entryRefusalText(result.refusal))
          }
          continue
        }
        if (result.refusal.kind === "source-missing") {
          await writeWaiting(key, entryRefusalText(result.refusal))
          continue
        }
        await writeSkipped(key, entryRefusalText(result.refusal))
        continue
      }
      if (entry.entryId === undefined) {
        await writeSkipped(key, text("the connector has no platform entry"))
        continue
      }
      if (findTargetEntry(deps.hub, subjectTarget, connectorId, mcp) !== undefined) {
        await writeSkipped(key, text("the target already has its own entry for this connector"))
        continue
      }
      const override = overrideOf(snapshot, subject, connectorId, mcp)
      if (overrideIsEmpty(override)) {
        await writeSkipped(key, text("the legacy record has no values to copy"))
        continue
      }
      const target = subjectRef(subject)
      const existing = deps.hub.entries.override(target, entry.entryId)
      if (existing !== undefined) {
        if (canonicalJson(existing as never) === canonicalJson(override as never)) {
          await writeDone(key)
        } else {
          await writeSkipped(key, text("the target already has an override for this connector"))
        }
        continue
      }
      const result = await deps.hub.entries.setOverride(target, entry.entryId, override)
      if (result.ok) {
        await writeDone(key)
      } else {
        await writeSkipped(key, overrideRefusalText(result.refusal))
      }
    }
  }

  for (const connectorId of ["desktop", "browser"] as const) {
    const records = snapshot.settings
      .filter((record) => record.connectorId === connectorId)
      .sort((left, right) => (left.botId < right.botId ? -1 : left.botId > right.botId ? 1 : 0))
    for (const record of records) {
      const key = `bot-entry:${record.botId}:${connectorId}`
      expected.add(key)
      const current = steps.get(key)
      if (current?.state === "done" || current?.state === "skipped") continue
      if (!deps.bots.exists(record.botId)) {
        await writeSkipped(key, text(`the bot "${record.botId}" no longer exists`))
        continue
      }
      if (!record.enabled) {
        await writeSkipped(key, text("the connector was off for this bot"))
        continue
      }
      if (!hasSource("catalog")) {
        await writeWaiting(key, text("the catalog source is not registered"))
        continue
      }
      if (!hasConnector(connectorId)) {
        await writeWaiting(key, text(`the connector "${connectorId}" is not installed`))
        continue
      }
      const base = await botEntryBaseOf(snapshot, record, connectorId)
      if (!base.ok) {
        await writeSkipped(key, base.reason)
        continue
      }
      const target = { kind: "bot", id: record.botId } as const
      const imported: ImportedEntry = {
        source: { id: "catalog", input: { connector: connectorId } },
        scope: { kind: "target", target },
        base: base.value,
        createdAt: record.updatedAt,
      }
      const result = await deps.hub.imports.entry(imported)
      if (result.ok) {
        await writeDone(key, result.entry.id)
        continue
      }
      if (result.refusal.kind === "duplicate") {
        const existing = findTargetEntry(deps.hub, target, connectorId, false)
        if (
          existing !== undefined &&
          canonicalJson(existing.base as never) === canonicalJson(base.value as never)
        ) {
          await writeDone(key, existing.id)
        } else {
          await writeSkipped(key, entryRefusalText(result.refusal))
        }
        continue
      }
      if (result.refusal.kind === "source-missing") {
        await writeWaiting(key, entryRefusalText(result.refusal))
        continue
      }
      await writeSkipped(key, entryRefusalText(result.refusal))
    }
  }

  const clientRecords = [...snapshot.clients].sort((left, right) =>
    left.provider < right.provider ? -1 : left.provider > right.provider ? 1 : 0,
  )
  for (const record of clientRecords) {
    const key = `client:${record.provider}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    const providerKnown = deps.hub.accounts
      .providers()
      .some((provider) => provider.id === record.provider)
    if (!providerKnown) {
      await writeWaiting(key, text(`the provider "${record.provider}" is not registered yet`))
      continue
    }
    const read = deps.readCredential()
    if (read === undefined) {
      await writeWaiting(key, text("the credential store is not ready"))
      continue
    }
    const built = await clientImportOf(record, read)
    if (!built.ok) {
      await writeSkipped(key, text(built.reason))
      continue
    }
    const result = await deps.hub.imports.client(built.value)
    if (result.ok) {
      await writeDone(key)
      continue
    }
    if (result.refusal.kind === "provider-missing") {
      await writeWaiting(key, clientRefusalText(result.refusal))
      continue
    }
    await writeSkipped(key, clientRefusalText(result.refusal))
  }

  const connectionRecords = [...snapshot.connections].sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
  )
  for (const record of connectionRecords) {
    const key = `connection:${record.id}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    const existing = deps.hub.accounts
      .connections()
      .find((connection) => connection.id === record.id)
    if (existing !== undefined) {
      if (existing.provider === record.provider) await writeDone(key)
      else {
        await writeSkipped(
          key,
          text(
            `the platform already has an account "${record.id}" for another provider "${existing.provider}"`,
          ),
        )
      }
      continue
    }
    const providerKnown = deps.hub.accounts
      .providers()
      .some((provider) => provider.id === record.provider)
    if (!providerKnown) {
      await writeWaiting(key, text(`the provider "${record.provider}" is not registered yet`))
      continue
    }
    const read = deps.readCredential()
    if (read === undefined && record.authority.kind !== "managed") {
      await writeWaiting(key, text("the credential store is not ready"))
      continue
    }
    const built = await connectionImportOf(record, read)
    if (!built.ok) {
      await writeSkipped(key, text(built.reason))
      continue
    }
    const result = await deps.hub.imports.connection(built.value)
    if (result.ok) {
      await writeDone(key)
      continue
    }
    if (result.refusal.kind === "provider-missing") {
      await writeWaiting(key, connectionRefusalText(result.refusal))
      continue
    }
    if (result.refusal.kind === "id-exists") {
      const raced = deps.hub.accounts
        .connections()
        .find((connection) => connection.id === record.id)
      if (raced !== undefined && raced.provider === record.provider) await writeDone(key)
      else await writeSkipped(key, connectionRefusalText(result.refusal))
      continue
    }
    await writeSkipped(key, connectionRefusalText(result.refusal))
  }

  const deliveryRecords = snapshot.settings
    .filter((record) => record.events !== undefined)
    .sort((left, right) =>
      left.botId === right.botId
        ? left.connectorId < right.connectorId
          ? -1
          : left.connectorId > right.connectorId
            ? 1
            : 0
        : left.botId < right.botId
          ? -1
          : 1,
    )
  for (const record of deliveryRecords) {
    const key = `delivery:${record.botId}:${record.connectorId}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    if (record.events === undefined) continue
    const info = botConnectorEntryInfo(
      steps,
      record.botId,
      record.connectorId,
      mcpIds.has(record.connectorId),
    )
    if (info.state === "waiting") {
      await writeWaiting(key, text("waiting for the connector entry"))
      continue
    }
    if (info.entryId === undefined) {
      await writeSkipped(key, text("the connector has no platform entry"))
      continue
    }
    if (!deps.bots.exists(record.botId)) {
      await writeSkipped(key, text(`the bot "${record.botId}" no longer exists`))
      continue
    }
    const deliveryKey = inboxDeliveryKey(record.botId, info.entryId)
    const existing = deps.inboxDeliveries.get(deliveryKey)
    if (existing !== record.events) {
      await deps.inboxDeliveries.put(deliveryKey, record.events)
      changed()
    }
    await writeDone(key)
  }

  const policyByConnection = new Map<string, LegacySenderPolicyRecord>()
  for (const policy of snapshot.senderPolicies) policyByConnection.set(policy.connectionId, policy)
  const eventBots = [
    ...new Set(
      snapshot.events.filter((event) => event.state !== "acked").map((event) => event.botId),
    ),
  ].sort()
  const eventsByBot = new Map<string, LegacyEventRecord[]>()
  for (const event of snapshot.events) {
    const list = eventsByBot.get(event.botId) ?? []
    list.push(event)
    eventsByBot.set(event.botId, list)
  }

  for (const botId of eventBots) {
    const key = `inbox:${botId}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    if (!deps.bots.exists(botId)) {
      await writeSkipped(key, text(`the bot "${botId}" no longer exists`))
      continue
    }
    const events = (eventsByBot.get(botId) ?? [])
      .filter((event) => event.state === "new" || event.state === "notified")
      .sort((left, right) => left.receivedAt - right.receivedAt)
    let waiting = false
    const streams = new Map<string, { entryId: string; connectionId: string; connector: string }>()
    for (const event of events) {
      const info = botConnectorEntryInfo(
        steps,
        botId,
        event.connectorId,
        mcpIds.has(event.connectorId),
      )
      if (info.state === "waiting") {
        waiting = true
        continue
      }
      if (info.entryId === undefined) continue
      if (!event.gap && LEGACY_SCREENED_CONNECTORS.has(event.connectorId)) {
        const policy = policyByConnection.get(event.connectionId)
        if (policy === undefined) continue
        if (!legacySenderVisible(policy, event.sender ?? { kind: "anonymous" })) continue
      }
      const streamKey = JSON.stringify([info.entryId, event.connectionId])
      streams.set(streamKey, {
        entryId: info.entryId,
        connectionId: event.connectionId,
        connector: event.connectorId,
      })
      const eventKey = inboxEventKey(botId, info.entryId, event.connectionId, event.key)
      if (deps.inboxEvents.get(eventKey) === undefined) {
        await deps.inboxEvents.put(eventKey, {
          id: event.id,
          connector: event.connectorId,
          kind: event.kind,
          occurredAt: event.occurredAt,
          receivedAt: event.receivedAt,
          summary: event.summary,
          ref: event.ref,
          own: event.own,
          gap: event.gap,
          state: event.state,
          seq: 0,
        })
        changed()
      }
    }
    if (waiting) {
      await writeWaiting(key, text("waiting for the connector entry"))
      continue
    }
    const at = now()
    for (const stream of streams.values()) {
      const gapKey = inboxEventKey(botId, stream.entryId, stream.connectionId, gapKeyOf)
      if (deps.inboxEvents.get(gapKey) === undefined) {
        await deps.inboxEvents.put(gapKey, {
          id: `mig-gap:${botId}:${stream.entryId}:${stream.connectionId}`,
          connector: stream.connector,
          kind: "gap",
          occurredAt: at,
          receivedAt: at,
          summary: MIGRATION_GAP_TEXT,
          ref: null,
          own: false,
          gap: true,
          state: "new",
          seq: 0,
        })
        changed()
      }
    }
    await writeDone(key)
  }

  const actions = [...snapshot.actions].sort((left, right) =>
    left.createdAt === right.createdAt
      ? left.id < right.id
        ? -1
        : left.id > right.id
          ? 1
          : 0
      : left.createdAt - right.createdAt,
  )
  for (const action of actions) {
    const key = `action:${action.id}`
    expected.add(key)
    const current = steps.get(key)
    if (current?.state === "done" || current?.state === "skipped") continue
    if (deps.ledger.get(action.id) !== undefined) {
      await writeDone(key)
      continue
    }
    const info = botConnectorEntryInfo(
      steps,
      action.botId,
      action.connectorId,
      mcpIds.has(action.connectorId),
    )
    if (info.state === "waiting") {
      await writeWaiting(key, text("waiting for the connector entry"))
      continue
    }
    const entryId = info.entryId ?? findEntryIdForBot(deps.hub, action.botId, action.connectorId)
    const base = {
      id: action.id,
      botId: action.botId,
      connectorId: action.connectorId,
      tool: action.tool,
      args: action.args,
      preview: action.preview,
      ...(action.snapshot === undefined ? {} : { snapshot: action.snapshot }),
      ...(action.connectionId === undefined ? {} : { connectionId: action.connectionId }),
      ...(entryId === undefined ? {} : { entryId }),
      sessionId: action.sessionId,
      createdAt: action.createdAt,
      expiresAt: action.expiresAt,
    }
    let next: ConnectorAction
    let publish = false
    switch (action.status.state) {
      case "pending":
      case "approved": {
        publish = true
        if (action.expiresAt <= now()) {
          next = {
            ...base,
            status: { state: "expired", finishedAt: action.expiresAt },
          }
          break
        }
        let imported: PendingCallImportResult
        try {
          imported = await importPendingCall(
            deps.hub.imports,
            action,
            entryId,
            deps.sessionClass(action.botId, action.sessionId),
          )
        } catch (error) {
          imported = {
            ok: false,
            reason: text(
              `the connector platform could not import the approval: ${messageOf(error)}`,
            ),
          }
        }
        if (imported.ok) {
          next = {
            ...base,
            token: imported.token,
            status:
              action.status.state === "pending"
                ? { state: "pending" }
                : { state: "approved", decision: action.status.decision },
          }
        } else {
          next = {
            ...base,
            status: {
              state: "dropped",
              finishedAt: now(),
              reason: actionDroppedReason(imported.reason),
            },
          }
        }
        break
      }
      case "executing":
        next = {
          ...base,
          status: {
            state: "interrupted",
            decision: action.status.decision,
            startedAt: action.status.startedAt,
            finishedAt: now(),
          },
        }
        break
      case "succeeded":
      case "failed":
      case "interrupted":
      case "rejected":
      case "expired":
      case "cancelled":
        next = { ...base, status: action.status }
        break
    }
    if (publish) await deps.ledger.create(next)
    else await deps.ledger.adopt(next)
    await writeDone(key)
  }

  const finalSteps = new Map([...deps.steps.entries()])
  const incomplete = [...expected].some((key) => {
    const record = finalSteps.get(key)
    return record === undefined || record.state === "waiting"
  })
  const anyWaiting = [...finalSteps.values()].some((record) => record.state === "waiting")
  const counts = countSteps([...finalSteps.entries()], expected)
  if (incomplete || anyWaiting) {
    return { completed: false, removals, heldMails, counts }
  }
  const doneMarker: MigrationMarker = {
    version: 1,
    at: now(),
    counts: { byKind: counts, removals, heldMails },
  }
  await deps.marker.put(MIGRATION_MARKER_KEY, doneMarker)
  changed()
  return { completed: true, removals, heldMails, counts }
}

async function importPendingCall(
  imports: ConnectorImports,
  action: LegacyActionRecord,
  entryId: string | undefined,
  sessionClass: BotSessionClass | undefined,
): Promise<PendingCallImportResult> {
  if (entryId === undefined) {
    return { ok: false, reason: text("the connector has no platform entry") }
  }
  if (sessionClass === undefined) {
    return {
      ok: false,
      reason: text(`the session "${action.sessionId}" is not known for bot "${action.botId}"`),
    }
  }
  const imported: ImportedPendingCall = {
    target: { kind: "bot", id: action.botId },
    entryId,
    toolName: `${action.connectorId}_${action.tool}`,
    args: action.args,
    ...(action.connectionId === undefined ? {} : { account: action.connectionId }),
    preview: action.preview,
    ...(action.snapshot === undefined ? {} : { snapshot: action.snapshot }),
    sessionId: action.sessionId,
    sessionClass,
    createdAt: action.createdAt,
    ttlMs: action.expiresAt - action.createdAt,
    ...(action.status.state === "approved" ? { approvedAt: action.status.decision.at } : {}),
  }
  return imports.pendingCall(imported)
}

const overrideRefusalText = (refusal: {
  readonly kind: string
  readonly [key: string]: unknown
}): ConnectorText => {
  switch (refusal.kind) {
    case "not-found":
      return text(`the connector entry "${String(refusal.entry)}" is not known`)
    case "not-visible":
      return text("the connector entry is not visible to this target")
    case "invalid-values":
      return (refusal.problem as ConnectorText | undefined) ?? text("the override is not valid")
    case "blocked": {
      const blocks = refusal.blocks as readonly { readonly kind: string }[] | undefined
      const kinds = (blocks ?? []).map((block) => block.kind)
      return text(`the connector cannot be turned on for this target: ${kinds.join(", ")}`)
    }
    case "required": {
      const connectors = refusal.connectors as readonly string[] | undefined
      return text(`other connectors need this one to stay on: ${(connectors ?? []).join(", ")}`)
    }
    default:
      return text(`the platform refused the override (${refusal.kind})`)
  }
}

async function botEntryBaseOf(
  snapshot: Awaited<ReturnType<typeof readLegacySnapshot>>,
  record: {
    readonly botId: string
    readonly connectorId: string
    readonly values: Readonly<Record<string, string | number | boolean>>
  },
  connectorId: string,
): Promise<
  | {
      readonly ok: true
      readonly value: {
        accounts: string[]
        settings: Record<string, string | number | boolean>
        permissions: Record<string, "allow" | "ask" | "disallow">
      }
    }
  | { readonly ok: false; readonly reason: ConnectorText }
> {
  const permissions: Record<string, "allow" | "ask" | "disallow"> = {}
  for (const permission of snapshot.permissions) {
    if (permission.botId !== record.botId || permission.connectorId !== connectorId) continue
    if (permission.connectionId !== undefined) {
      return {
        ok: false,
        reason: text("the connector has an account permission, but this connector has no accounts"),
      }
    }
    permissions[permission.tool] = permission.permission
  }
  return {
    ok: true,
    value: { accounts: [], settings: { ...record.values }, permissions },
  }
}

function countSteps(
  entries: readonly [string, MigrationStepRecord][],
  expected: ReadonlySet<string>,
): MigrationCounts {
  const counts = Object.fromEntries(
    MIGRATION_STEP_KINDS.map((kind) => [kind, { done: 0, skipped: 0, waiting: 0, pending: 0 }]),
  ) as Record<string, { done: number; skipped: number; waiting: number; pending: number }>
  const present = new Set<string>()
  for (const [key, record] of entries) {
    present.add(key)
    const kind = migrationKindOf(key)
    const target = counts[kind]
    if (target === undefined) continue
    target[record.state] += 1
  }
  for (const key of expected) {
    if (present.has(key)) continue
    const target = counts[migrationKindOf(key)]
    if (target !== undefined) target.pending += 1
  }
  return counts as MigrationCounts
}
