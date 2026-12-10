import type { Duplex } from "node:stream"
import type { BotEnvironmentTcp } from "../../internal"
import type {
  SpaceAccessRecord,
  SpaceKvRecord,
  SpaceRecord,
  SpaceRevision,
  SpaceSettingsRecord,
} from "../../shared/spaces"
import { SPACE_LIMITS, spaceIdOf } from "../../shared/spaces"
import type { OwnerApprovals } from "../interactions/owner-approval"
import type { NoticeSpace } from "../notices/domain"
import type { NoticeContent } from "../notices/outbox"
import type { BotTable } from "../registry"
import type { OperationLock, WriteQueue } from "../storage/lifetime"
import { createSpaceAccess, type SpaceAccess } from "./access"
import { openSpaceBlobs, type SpaceBlobIo } from "./blobs"
import { createEnvironmentHttpSource } from "./environment-http"
import { createSpaceEvents } from "./events"
import {
  createSpaceHttp,
  type SpaceHttpRequest,
  type SpaceHttpResponse,
  type SpaceUpgradeAttempt,
  type SpaceUpgradeResult,
} from "./http"
import { createSpaceKv } from "./kv"
import { createSpaceLive } from "./live"
import { createSpaceManager, type SpaceManager, type SpacePlace } from "./manage"
import { createSpacesPanel, type SpacesPanel } from "./panel"
import { createSpaceRelays, type SpaceRelays } from "./relays"
import { createSnapshotSource, createSpaceSources } from "./sources"
import { createSpaceStore, type SpaceStore } from "./store"
import { createSpaceTools, type SpaceTools, type SpaceToolsDeps } from "./tool"
import { createSpaceUpgrades } from "./upgrades"

export interface BotSpacesTables {
  readonly spaces: BotTable<SpaceRecord>
  readonly revisions: BotTable<SpaceRevision>
  readonly access: BotTable<SpaceAccessRecord>
  readonly kv: BotTable<SpaceKvRecord>
  readonly spaceSettings: BotTable<SpaceSettingsRecord>
}

export interface BotSpacesStorage {
  readonly spaces: WriteQueue
  readonly blobs: WriteQueue
  readonly lock: OperationLock
}

export interface BotSpacesDeps {
  readonly tables: BotSpacesTables
  readonly storage: BotSpacesStorage
  readonly blobIo: SpaceBlobIo
  sha256Hex(bytes: Uint8Array): string
  randomToken(): string
  readonly wrapperScriptHash: string
  place(botId: string): SpacePlace | undefined
  exists(botId: string): boolean
  bot(botId: string): { readonly name: string } | undefined
  avatar(botId: string): Promise<string>
  advertisedUrl(): string | undefined
  readonly notices: {
    enqueue(botId: string, notice: NoticeContent, space: NoticeSpace): Promise<void>
    withdraw(matches: (space: NoticeSpace) => boolean): Promise<number>
    pending(spaceId: string): number
  }
  readonly tool: Pick<SpaceToolsDeps, "sealed" | "session" | "turn">
  tcp(botId: string): BotEnvironmentTcp | undefined
  portAnswers(botId: string, port: number, signal: AbortSignal): Promise<boolean>
  readonly approvals: {
    readonly visibility: OwnerApprovals
    readonly visitorWrites: OwnerApprovals
    readonly link: OwnerApprovals
    readonly serve: OwnerApprovals
  }
  newNonce(): string
  now(): number
  later(ms: number, work: () => void): () => void
  warn(message: string): void
}

export interface BotSpaces {
  readonly store: SpaceStore
  readonly access: SpaceAccess
  readonly relays: SpaceRelays
  readonly manager: SpaceManager
  readonly tools: SpaceTools
  readonly panel: SpacesPanel
  handle(request: SpaceHttpRequest): Promise<SpaceHttpResponse>
  upgrade(
    attempt: SpaceUpgradeAttempt,
    client: Duplex,
    head: Uint8Array,
  ): Promise<SpaceUpgradeResult>
  spaces(botId: string): readonly SpaceRecord[]
  onChange(listener: (botId: string) => void): () => void
  dispose(): void
}

export async function openBotSpaces(deps: BotSpacesDeps): Promise<BotSpaces> {
  const store = createSpaceStore({ ...deps.tables, queue: deps.storage.spaces })
  const blobs = await openSpaceBlobs({
    io: deps.blobIo,
    sha256: deps.sha256Hex,
    queue: deps.storage.blobs,
  })
  const encoder = new TextEncoder()
  const access = createSpaceAccess({
    store,
    randomToken: deps.randomToken,
    sha256: (text) => deps.sha256Hex(encoder.encode(text)),
    now: deps.now,
  })
  const live = createSpaceLive({
    later: deps.later,
    valid: (subscriber) => access.stillValid(subscriber.access),
  })
  const kv = createSpaceKv({ store, live, now: deps.now })
  const events = createSpaceEvents({
    enqueue: deps.notices.enqueue,
    withdraw: deps.notices.withdraw,
    pending: deps.notices.pending,
    newNonce: deps.newNonce,
    later: deps.later,
    now: deps.now,
    warn: deps.warn,
  })
  const sources = createSpaceSources()
  sources.register(createSnapshotSource({ store, blobs }))
  sources.register(createEnvironmentHttpSource({ tcp: deps.tcp, later: deps.later }))
  const upgrades = createSpaceUpgrades()
  const relays = createSpaceRelays()
  const manager = createSpaceManager({
    store,
    blobs,
    access,
    live,
    upgrades,
    relays,
    sources,
    events,
    kv,
    lock: deps.storage.lock,
    place: deps.place,
    now: deps.now,
    warn: deps.warn,
  })
  const tools = createSpaceTools({
    ...deps.tool,
    publicBaseUrl: () => store.settings()?.publicBaseUrl ?? null,
    approvals: deps.approvals,
    manager,
    store,
    access,
    kv,
    live,
    portAnswers: (botId, port, signal) => deps.portAnswers(botId, port, signal),
  })
  const panel = createSpacesPanel({
    store,
    access,
    live,
    manager,
    exists: deps.exists,
    advertisedUrl: deps.advertisedUrl,
  })
  const http = createSpaceHttp({
    access,
    sources,
    kv,
    events,
    live,
    upgrades,
    relays,
    liveLimit: SPACE_LIMITS.liveStreams,
    bot: deps.bot,
    avatar: deps.avatar,
    wrapperScriptHash: deps.wrapperScriptHash,
    now: deps.now,
    later: deps.later,
  })
  await manager.forget(deps.exists)
  await manager.collect()
  return {
    store,
    access,
    relays,
    manager,
    tools,
    panel,
    handle: (request) => http.handle(request),
    upgrade: (attempt, client, head) => http.upgrade(attempt, client, head),
    spaces: (botId) => store.list(botId),
    onChange: (listener) =>
      store.subscribe((change) => {
        if (change.kind !== "settings") listener(change.botId)
      }),
    dispose() {
      events.dispose()
      live.dispose()
      upgrades.dispose()
      relays.dispose()
      void sources.dispose()
    },
  }
}

export const spaceIdsOf = (spaces: readonly SpaceRecord[]) =>
  spaces.map((space) => spaceIdOf(space.botId, space.slug))
