import type { ConnectionRemovalView } from "../../shared/connections"
import { storageClosed } from "../storage/lifetime"
import type { ConnectionRecord, RemovalRecord } from "./domain"
import type { ManagedStatus } from "./managed-status"
import type { ConnectionProviders } from "./providers"
import type { ConnectionStore } from "./store"
import { messageOf } from "./texts"

export interface ConnectionRemovalsDeps {
  providers: Pick<ConnectionProviders, "get">
  store: Pick<ConnectionStore, "removals" | "putRemoval" | "dropRemoval" | "byAccount">
  readiness: Pick<ManagedStatus, "subscribeReadiness">
  deadline(ms: number): AbortSignal
  now(): number
  warn(message: string): void
}

export type ManagedRemovalResult =
  | { readonly revoked: true }
  | { readonly revoked: false; readonly reason: string }

export interface ConnectionRemovals {
  remove(record: ConnectionRecord, detach: () => Promise<void>): Promise<ManagedRemovalResult>
  views(): readonly ConnectionRemovalView[]
  start(): () => void
}

const REMOVE_TIMEOUT_MS = 60_000

export function createConnectionRemovals(deps: ConnectionRemovalsDeps): ConnectionRemovals {
  const running = new Map<string, Promise<ManagedRemovalResult>>()
  const later = (name: string) => `bot-core removes it at ${name} when ${name} is ready again`
  const pending = async (tombstone: RemovalRecord, problem: string) => {
    await deps.store.putRemoval({ ...tombstone, problem })
    return { revoked: false as const, reason: problem }
  }
  const run = async (tombstone: RemovalRecord): Promise<ManagedRemovalResult> => {
    const identity = {
      at: "provider",
      provider: tombstone.provider,
      subject: tombstone.subject,
    } as const
    if (deps.store.byAccount(identity) !== undefined) {
      await deps.store.dropRemoval(tombstone.connectionId)
      return {
        revoked: false,
        reason: "the account was signed in again, so it was not removed at its provider",
      }
    }
    const provider = deps.providers.get(tombstone.provider)
    if (provider?.kind !== "managed") {
      return pending(
        tombstone,
        `the provider "${tombstone.provider}" is not registered now; ${later(tombstone.provider)}`,
      )
    }
    if (provider.readiness.read().state !== "ready") {
      return pending(tombstone, `${provider.name} is not ready; ${later(provider.name)}`)
    }
    let problem: string
    try {
      const removal: unknown = await provider.remove(
        {
          connectionId: tombstone.connectionId,
          subject: tombstone.subject,
          reference: tombstone.reference,
        },
        deps.deadline(REMOVE_TIMEOUT_MS),
      )
      const answer = removal as { removed?: unknown; reason?: unknown } | null
      if (answer?.removed === true) {
        await deps.store.dropRemoval(tombstone.connectionId)
        return { revoked: true }
      }
      problem =
        answer?.removed === false && typeof answer.reason === "string"
          ? answer.reason
          : `${provider.name} gave an answer that is not a removal`
    } catch (error) {
      problem = messageOf(error)
    }
    deps.warn(
      `bot-core: ${provider.name} did not remove the account of connection "${tombstone.connectionId}": ${problem}`,
    )
    return pending(
      tombstone,
      `${provider.name} did not remove the account (${problem}); ${later(provider.name)}`,
    )
  }
  const attempt = (tombstone: RemovalRecord) => {
    const active = running.get(tombstone.connectionId)
    if (active !== undefined) return active
    const work = run(tombstone).finally(() => running.delete(tombstone.connectionId))
    running.set(tombstone.connectionId, work)
    return work
  }
  const retry = (providerId: string) => {
    const provider = deps.providers.get(providerId)
    if (provider?.kind !== "managed" || provider.readiness.read().state !== "ready") return
    for (const tombstone of deps.store.removals()) {
      if (tombstone.provider !== providerId) continue
      attempt(tombstone).catch((error: unknown) => {
        if (storageClosed(error)) return
        deps.warn(`bot-core: could not retry removing an account: ${messageOf(error)}`)
      })
    }
  }
  return {
    async remove(record, detach) {
      if (record.authority.kind !== "managed") {
        throw new Error("only accounts kept by their provider are removed there")
      }
      const tombstone: RemovalRecord = {
        connectionId: record.id,
        provider: record.provider,
        subject: record.account.subject,
        reference: record.authority.reference,
        label: record.label,
        ...(record.account.email === undefined ? {} : { email: record.account.email }),
        since: deps.now(),
      }
      await deps.store.putRemoval(tombstone)
      await detach()
      return attempt(tombstone)
    },
    views: () =>
      deps.store.removals().map((tombstone) => ({
        connectionId: tombstone.connectionId,
        provider: tombstone.provider,
        label: tombstone.label,
        ...(tombstone.email === undefined ? {} : { email: tombstone.email }),
        since: tombstone.since,
        ...(tombstone.problem === undefined ? {} : { problem: tombstone.problem }),
      })),
    start() {
      const off = deps.readiness.subscribeReadiness(retry)
      for (const providerId of new Set(deps.store.removals().map((item) => item.provider))) {
        retry(providerId)
      }
      return off
    },
  }
}
