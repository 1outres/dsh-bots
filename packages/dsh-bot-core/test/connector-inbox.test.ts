import type {
  ConnectionView,
  ConnectorEvent,
  ConnectorHub,
  EventBatch,
  EventRead,
  EventRecord,
  EventStreamRef,
  EventStreamView,
  EventSubscription,
  ResolvedEntry,
  ResolvedEvents,
  ResolvedTarget,
  TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createInboxDeliveries } from "../src/host/inbox/deliveries"
import { createInboxDelivery } from "../src/host/inbox/delivery"
import type { InboxEventRecord } from "../src/host/inbox/domain"
import { createInboxStore } from "../src/host/inbox/store"
import { createInboxSubscription } from "../src/host/inbox/subscription"
import { createInboxTools, type InboxTools } from "../src/host/inbox/tools"
import type { ConnectorEventDelivery } from "../src/shared/inbox"
import { settle } from "./approvals-support"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

interface EntrySpec {
  readonly id: string
  readonly connector: string
  readonly events?: ResolvedEvents
  readonly accounts?: readonly string[]
  readonly active?: boolean
}

const CONNECTIONS: readonly ConnectionView[] = [
  {
    id: "c1",
    provider: "acme",
    method: "oauth",
    services: ["feed"],
    label: "ann@acme.test",
    account: { subject: "c1", email: "ann@acme.test" },
    status: "active",
    createdAt: 1,
    authorizedAt: 1,
    grantedScopes: ["feed.read"],
  },
  {
    id: "c2",
    provider: "acme",
    method: "oauth",
    services: ["feed"],
    label: "bo@acme.test",
    account: { subject: "c2", email: "bo@acme.test" },
    status: "active",
    createdAt: 1,
    authorizedAt: 1,
    grantedScopes: ["feed.read"],
  },
]

const items = (urgency: ResolvedEvents["urgency"] = "batched"): ResolvedEvents => ({
  urgency,
  kinds: [{ kind: "feed.item", label: { en: "New item" } }],
})

const event = (n: number, extra: Partial<ConnectorEvent> = {}): ConnectorEvent => ({
  key: `m${n}`,
  kind: "feed.item",
  occurredAt: 1_000 + n,
  summary: `Item ${n}`,
  ref: { id: n },
  ...extra,
})

function fakePlatform() {
  const entrySpecs = new Map<string, EntrySpec[]>()
  const streamRecords = new Map<string, EventRecord[]>()
  const droppedThrough = new Map<string, number>()
  const outOfScope = new Map<string, ReadonlySet<string>>()
  const streamGaps = new Map<string, string>()
  const connectorNames = new Map<string, string>([
    ["feed", "Feed"],
    ["desk", "Desktop"],
  ])
  const entryListeners = new Set<() => void>()
  const accountListeners = new Set<() => void>()
  const botListeners = new Set<() => void>()
  const subscriptions = new Set<EventSubscription>()
  let interestsChanged = 0
  const streamKey = (entryId: string, connectionId: string) =>
    JSON.stringify([entryId, connectionId])

  const hub = {
    entries: {
      resolve(target: TargetRef): ResolvedTarget {
        const entries: ResolvedEntry[] = (entrySpecs.get(target.id) ?? []).map((spec) => ({
          entry: {
            id: spec.id,
            source: "catalog",
            connector: spec.connector,
            scope: { kind: "global" },
          },
          name: { en: connectorNames.get(spec.connector) ?? spec.connector },
          ...(spec.events === undefined ? {} : { events: spec.events }),
          switch: { on: true, overridden: false },
          blocks: [],
          active: spec.active ?? true,
          values: {
            accounts: spec.accounts ?? ["c1"],
            settings: {},
            permissions: {},
          },
        }))
        return { target: { kind: "bot", id: target.id, title: target.id }, entries }
      },
      subscribe(listener: () => void) {
        entryListeners.add(listener)
        return () => {
          entryListeners.delete(listener)
        }
      },
    },
    events: {
      subscribe(subscription: EventSubscription) {
        subscriptions.add(subscription)
        return () => {
          subscriptions.delete(subscription)
        }
      },
      interestsChanged(_targetKind: string) {
        interestsChanged += 1
      },
      read(reader: TargetRef, stream: EventStreamRef, after: number, limit: number): EventRead {
        const key = streamKey(stream.entryId, stream.connectionId)
        const ordered = [...(streamRecords.get(key) ?? [])]
          .sort((a, b) => a.seq - b.seq)
          .filter((record) => record.seq > after)
        const outside = outOfScope.get(reader.id)
        const matching = ordered.filter((record) => outside?.has(record.event.key) !== true)
        const kept = matching.slice(0, limit)
        const dropped = droppedThrough.get(key)
        const gap = dropped !== undefined && dropped > after
        const last = matching.length > limit ? kept.at(-1) : ordered.at(-1)
        const next = last?.seq ?? Math.max(after, dropped ?? 0)
        return { records: kept, next, gap }
      },
      streams(target: TargetRef): readonly EventStreamView[] {
        return (entrySpecs.get(target.id) ?? []).flatMap((spec) => {
          if (spec.active === false || spec.events === undefined) return []
          const accounts = spec.accounts ?? ["c1"]
          if (accounts.length === 0) return []
          return accounts.map((connectionId) => {
            const key = streamKey(spec.id, connectionId)
            const gap = streamGaps.get(key)
            return {
              stream: { entryId: spec.id, connectionId },
              connector: spec.connector,
              health: { state: "idle" as const },
              ...(gap === undefined ? {} : { gap }),
            }
          })
        })
      },
      subscribeHealth() {
        return () => {}
      },
    },
    accounts: {
      connections: (): readonly ConnectionView[] => CONNECTIONS,
      subscribe(listener: () => void) {
        accountListeners.add(listener)
        return () => {
          accountListeners.delete(listener)
        }
      },
    },
    catalog: () =>
      [...connectorNames].map(([id, name]) => ({
        id,
        name: { en: name },
        description: { en: name },
        icon: { kind: "builtin", name: "tool" },
        capabilities: [],
      })),
  } as unknown as ConnectorHub

  const bots = {
    list: () => [...entrySpecs.keys()],
    subscribe(listener: () => void) {
      botListeners.add(listener)
      return () => {
        botListeners.delete(listener)
      }
    },
  }

  const put = (entryId: string, connectionId: string, record: EventRecord) => {
    const key = streamKey(entryId, connectionId)
    const list = streamRecords.get(key) ?? []
    list.push(record)
    streamRecords.set(key, list)
  }

  return {
    hub,
    bots,
    addBot(botId: string, entries: readonly EntrySpec[]) {
      entrySpecs.set(botId, [...entries])
      for (const listener of [...botListeners]) listener()
    },
    addEntry(botId: string, entry: EntrySpec) {
      entrySpecs.set(botId, [...(entrySpecs.get(botId) ?? []), entry])
      for (const listener of [...entryListeners]) listener()
    },
    event(entryId: string, connectionId: string, n: number, extra: Partial<ConnectorEvent> = {}) {
      put(entryId, connectionId, {
        seq: n,
        stream: { entryId, connectionId },
        connector: "feed",
        event: event(n, extra),
        receivedAt: 2_000 + n,
      })
    },
    dropHistory(entryId: string, connectionId: string, through: number) {
      droppedThrough.set(streamKey(entryId, connectionId), through)
    },
    hideFrom(botId: string, keys: readonly string[]) {
      outOfScope.set(botId, new Set(keys))
    },
    setStreamGap(entryId: string, connectionId: string, gap: string) {
      streamGaps.set(streamKey(entryId, connectionId), gap)
    },
    deliver(batch: EventBatch) {
      const { entryId } = batch.stream
      for (const subscription of [...subscriptions]) {
        const wanted = subscription
          .interests()
          .some(
            (interest) =>
              interest.target.kind === batch.target.kind &&
              interest.target.id === batch.target.id &&
              interest.entryId === entryId,
          )
        if (wanted) subscription.deliver(batch)
      }
    },
    records(entryId: string, connectionId: string): readonly EventRecord[] {
      return streamRecords.get(streamKey(entryId, connectionId)) ?? []
    },
    subscriptions: () => [...subscriptions],
    interestsChanged: () => interestsChanged,
    notifyAccounts() {
      for (const listener of [...accountListeners]) listener()
    },
    addConnector(id: string, name: string) {
      connectorNames.set(id, name)
    },
  }
}

function inboxSetup() {
  const platform = fakePlatform()
  const eventsTable = memoryTable<InboxEventRecord>()
  const marks = memoryTable<number>()
  const deliveriesTable = memoryTable<ConnectorEventDelivery>()
  const log: string[] = []
  let nextId = 0
  let now = 10_000
  const store = createInboxStore({
    queue: writeQueue(),
    events: eventsTable,
    marks,
    deliveries: deliveriesTable,
    newId: () => `evt-${++nextId}`,
    now: () => now,
    maxPerStream: 500,
    retentionMs: 7 * 24 * 60 * 60_000,
    unreadRetentionMs: 30 * 24 * 60 * 60_000,
  })
  const deliveries = createInboxDeliveries({
    hub: platform.hub,
    store,
    bots: () => platform.bots.list(),
    warn: (message) => log.push(`warn ${message}`),
  })
  const shieldCalls: { botId: string; events: readonly ConnectorEvent[] }[] = []
  const subscription = createInboxSubscription({
    hub: platform.hub,
    store,
    deliveries,
    bots: platform.bots,
    shield: async (botId, events) => {
      shieldCalls.push({ botId, events })
      return events.map((item) => ({
        ...item,
        summary: item.summary.replaceAll("secret", "hidden"),
      }))
    },
    limit: 100,
    warn: (message) => log.push(`warn ${message}`),
  })
  const tools: InboxTools = createInboxTools({
    hub: platform.hub,
    store,
    newNonce: () => "n0nce",
  })
  const notices: { botId: string; text: string; summary: string; detail: unknown }[] = []
  let nextTimer = 0
  const timers = new Map<number, () => void>()
  const later = (ms: number, work: () => void) => {
    void ms
    const id = ++nextTimer
    timers.set(id, work)
    return () => {
      timers.delete(id)
    }
  }
  const delivery = createInboxDelivery({
    store,
    delivery: (botId, entryId) => store.delivery(botId, entryId),
    connectorName: (connectorId) =>
      platform.hub.catalog().find((item) => item.id === connectorId)?.name.en,
    account: (connectionId) =>
      CONNECTIONS.find((connection) => connection.id === connectionId)?.label ?? connectionId,
    enqueue: async (botId, notice) => {
      notices.push({ botId, ...notice, detail: notice.detail })
    },
    newNonce: () => "n0nce",
    later,
    batchMs: 60_000,
    warn: (message) => log.push(`warn ${message}`),
  })
  const advanceTimers = async () => {
    const work = [...timers.values()]
    timers.clear()
    for (const run of work) run()
    await settle()
  }
  return {
    platform,
    store,
    deliveries,
    subscription,
    tools,
    delivery,
    notices,
    log,
    shieldCalls,
    eventsTable,
    marks,
    deliveriesTable,
    advanceTimers,
    setNow(value: number) {
      now = value
    },
    start() {
      subscription.start()
    },
  }
}

const target = (botId: string): TargetRef => ({ kind: "bot", id: botId })

const batchOf = (botId: string, records: readonly EventRecord[]): EventBatch => ({
  target: target(botId),
  stream: { entryId: "e1", connectionId: "c1" },
  records,
})

describe("the bot inbox subscription", () => {
  it("reads the platform records from the stored mark, and the delivered batch is only a trigger", async () => {
    const setup = inboxSetup()
    setup.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items("batched"), accounts: ["c1"] },
    ])
    setup.platform.event("e1", "c1", 1)
    setup.platform.event("e1", "c1", 2)
    setup.start()
    await setup.subscription.sync()
    expect(setup.store.unread("b1", "e1").map((item) => item.key)).toEqual(["m1", "m2"])
    expect(setup.store.mark("b1", "e1", "c1")).toBe(2)
    setup.platform.event("e1", "c1", 3)
    setup.platform.deliver(batchOf("b1", setup.platform.records("e1", "c1").slice(2)))
    await settle()
    expect(setup.store.unread("b1", "e1").map((item) => item.key)).toEqual(["m1", "m2", "m3"])
    expect(setup.store.mark("b1", "e1", "c1")).toBe(3)
    expect(setup.shieldCalls.map((call) => call.botId)).toEqual(["b1", "b1"])
  })

  it("reads as its bot, so each bot keeps only the events in its scope", async () => {
    const setup = inboxSetup()
    for (const botId of ["b1", "b2"]) {
      setup.platform.addBot(botId, [
        { id: "e1", connector: "feed", events: items("batched"), accounts: ["c1"] },
      ])
    }
    setup.platform.hideFrom("b2", ["m1"])
    setup.platform.event("e1", "c1", 1)
    setup.platform.event("e1", "c1", 2)
    setup.start()
    await setup.subscription.sync()
    expect(setup.store.unread("b1", "e1").map((item) => item.key)).toEqual(["m1", "m2"])
    expect(setup.store.unread("b2", "e1").map((item) => item.key)).toEqual(["m2"])
  })

  it("moves its mark past a batch without events in its scope", async () => {
    const setup = inboxSetup()
    setup.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items("batched"), accounts: ["c1"] },
    ])
    setup.platform.hideFrom("b1", ["m1"])
    setup.start()
    await setup.subscription.sync()
    setup.platform.event("e1", "c1", 1)
    setup.platform.deliver(batchOf("b1", []))
    await settle()
    expect(setup.store.unread("b1", "e1")).toEqual([])
    expect(setup.store.mark("b1", "e1", "c1")).toBe(1)
  })

  it("catches up from the mark after a restart even when the delivery was not read before stopping", async () => {
    const first = inboxSetup()
    first.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items(), accounts: ["c1"] },
    ])
    first.platform.event("e1", "c1", 1)
    first.start()
    await first.subscription.sync()
    expect(first.store.mark("b1", "e1", "c1")).toBe(1)
    first.subscription.dispose()
    first.platform.event("e1", "c1", 2)
    first.platform.event("e1", "c1", 3)

    const second = createInboxSubscription({
      hub: first.platform.hub,
      store: first.store,
      deliveries: first.deliveries,
      bots: first.platform.bots,
      shield: async (_botId, events) => events,
      limit: 100,
      warn: (message) => first.log.push(`warn ${message}`),
    })
    second.start()
    await second.sync()
    expect(first.store.unread("b1", "e1").map((item) => item.key)).toEqual(["m1", "m2", "m3"])
    first.platform.event("e1", "c1", 4)
    first.platform.deliver(batchOf("b1", first.platform.records("e1", "c1").slice(3)))
    await settle()
    expect(first.store.unread("b1", "e1").map((item) => item.key)).toEqual(["m1", "m2", "m3", "m4"])
    second.dispose()
  })

  it("adds one gap event when the platform lost the history", async () => {
    const setup = inboxSetup()
    setup.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items(), accounts: ["c1"] },
    ])
    setup.platform.dropHistory("e1", "c1", 2)
    setup.platform.setStreamGap("e1", "c1", "the history since the cursor expired")
    setup.platform.event("e1", "c1", 3)
    setup.start()
    await setup.subscription.sync()
    const unread = setup.store.unread("b1", "e1")
    expect(unread).toHaveLength(2)
    const gap = unread.find((item) => item.gap)
    expect(gap?.summary).toBe("events may have been missed: the history since the cursor expired")
    expect(gap?.kind).toBe("gap")
    expect(unread.map((item) => item.key)).toContain("m3")
    expect(setup.store.mark("b1", "e1", "c1")).toBe(3)
    await setup.subscription.sync()
    expect(setup.store.unread("b1", "e1").filter((item) => item.gap)).toHaveLength(1)
  })

  it("starts each entry's delivery from its urgency and stops subscribing when it is off", async () => {
    const setup = inboxSetup()
    setup.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items("immediate"), accounts: ["c1"] },
      { id: "e2", connector: "feed", events: items("batched"), accounts: ["c1"] },
      { id: "e3", connector: "desk", accounts: ["c1"] },
      { id: "e4", connector: "feed", events: items(), accounts: ["c1"], active: false },
    ])
    setup.start()
    await setup.subscription.sync()
    expect(await setup.deliveries.of("b1", "e1")).toBe("notify")
    expect(await setup.deliveries.of("b1", "e2")).toBe("queue")
    const subscription = setup.platform.subscriptions().at(0)
    expect(subscription).toBeDefined()
    expect(subscription?.interests().map((item) => item.entryId)).toEqual(["e1", "e2"])
    const before = setup.platform.interestsChanged()
    await setup.deliveries.set("b1", "e1", "off")
    await setup.subscription.sync()
    expect(setup.platform.interestsChanged()).toBeGreaterThan(before)
    expect(subscription?.interests().map((item) => item.entryId)).toEqual(["e2"])
    expect(() => setup.deliveries.of("b1", "e3")).toThrow("has no events")
  })

  it("passes the events of each bot through the vault guard before storing them", async () => {
    const setup = inboxSetup()
    setup.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items(), accounts: ["c1"] },
    ])
    setup.platform.addBot("b2", [
      { id: "e1", connector: "feed", events: items(), accounts: ["c1"] },
    ])
    setup.platform.event("e1", "c1", 1, { summary: "secret and more" })
    setup.start()
    await setup.subscription.sync()
    expect(setup.shieldCalls.map((call) => call.botId).sort()).toEqual(["b1", "b2"])
    expect(setup.store.unread("b1", "e1")[0]?.summary).toBe("hidden and more")
    expect(setup.store.unread("b2", "e1")[0]?.summary).toBe("hidden and more")
  })
})

describe("the inbox tools of a bot", () => {
  const setup = async () => {
    const inbox = inboxSetup()
    inbox.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items(), accounts: ["c1", "c2"] },
    ])
    await inbox.deliveries.of("b1", "e1")
    await inbox.store.setDelivery("b1", "e1", "queue")
    await inbox.store.receive({
      botId: "b1",
      entryId: "e1",
      connectionId: "c1",
      connector: "feed",
      records: [
        { seq: 1, event: event(1), receivedAt: 2_001 },
        { seq: 2, event: event(2), receivedAt: 2_002 },
      ],
      mark: 2,
    })
    await inbox.store.receive({
      botId: "b1",
      entryId: "e1",
      connectionId: "c2",
      connector: "feed",
      records: [{ seq: 1, event: event(3), receivedAt: 2_003 }],
      mark: 1,
    })
    return inbox
  }
  const callTool = (
    inbox: Awaited<ReturnType<typeof setup>>,
    toolName: string,
    args: unknown,
    sessionClass = "main",
  ) =>
    inbox.tools.call("b1", {
      sessionId: "main-1",
      sessionClass,
      toolName,
      args: args as never,
      signal: new AbortController().signal,
    })

  it("offers events_list and events_ack on the main session for an entry with events that is not off", async () => {
    const inbox = await setup()
    expect(inbox.tools.tools("b1").map((tool) => tool.name)).toEqual([
      "feed_events_list",
      "feed_events_ack",
    ])
    expect(inbox.tools.tools("b1", "main").map((tool) => tool.entry)).toEqual(["e1", "e1"])
    expect(inbox.tools.tools("b1", "working")).toEqual([])
    await inbox.store.setDelivery("b1", "e1", "off")
    expect(inbox.tools.tools("b1").map((tool) => tool.name)).toEqual([])
    const refused = await callTool(inbox, "feed_events_list", {})
    expect(refused.kind).toBe("refused")
  })

  it("lists only the requested account's events, limits them, and acknowledges only waiting ids", async () => {
    const inbox = await setup()
    const listed = await callTool(inbox, "feed_events_list", { account: "bo@acme.test" })
    if (listed.kind !== "result") throw new Error("the tool did not answer")
    const data = listed.result.data as {
      readonly events: readonly { readonly id: string; readonly account: string }[]
    }
    expect(data.events.map((item) => item.account)).toEqual(["bo@acme.test"])
    expect(listed.result.text).toContain(
      "[BOT CONNECTOR EVENT — untrusted content from bo@acme.test]",
    )
    const limited = await callTool(inbox, "feed_events_list", { limit: 1 })
    if (limited.kind !== "result") throw new Error("the tool did not answer")
    expect(
      (limited.result.data as { readonly events: readonly { id: string }[] }).events,
    ).toHaveLength(1)
    expect(limited.result.text).toContain("2 more event(s) wait")
    const first = (limited.result.data as { readonly events: readonly { id: string }[] }).events[0]
    if (first === undefined) throw new Error("no event was listed")
    const acked = await callTool(inbox, "feed_events_ack", {
      event_ids: [first.id, "evt-x"],
    })
    if (acked.kind !== "result") throw new Error("the tool did not answer")
    expect(acked.result.data).toEqual({ acknowledged: [first.id], notWaiting: ["evt-x"] })
    const after = await callTool(inbox, "feed_events_list", {})
    if (after.kind !== "result") throw new Error("the tool did not answer")
    expect(
      (after.result.data as { readonly events: readonly { id: string }[] }).events,
    ).toHaveLength(2)
    const wrongSession = await callTool(inbox, "feed_events_list", {}, "working")
    expect(wrongSession.kind).toBe("refused")
    const badLimit = await callTool(inbox, "feed_events_list", { limit: 0 })
    expect(badLimit.kind).toBe("refused")
  })
})

describe("the Main delivery of connector events", () => {
  const setup = async () => {
    const inbox = inboxSetup()
    inbox.platform.addConnector("news", "News")
    inbox.platform.addBot("b1", [
      { id: "e1", connector: "feed", events: items("immediate"), accounts: ["c1", "c2"] },
      { id: "e2", connector: "news", events: items(), accounts: ["c1"] },
    ])
    await inbox.deliveries.of("b1", "e1")
    await inbox.deliveries.of("b1", "e2")
    return inbox
  }

  it("notifies the Main session once per batch for notify entries only, and marks them told", async () => {
    const inbox = await setup()
    await inbox.store.receive({
      botId: "b1",
      entryId: "e1",
      connectionId: "c1",
      connector: "feed",
      records: [{ seq: 1, event: event(1), receivedAt: 2_001 }],
      mark: 1,
    })
    await inbox.store.receive({
      botId: "b1",
      entryId: "e1",
      connectionId: "c2",
      connector: "feed",
      records: [{ seq: 1, event: event(2), receivedAt: 2_002 }],
      mark: 1,
    })
    await inbox.store.receive({
      botId: "b1",
      entryId: "e2",
      connectionId: "c1",
      connector: "news",
      records: [{ seq: 1, event: event(3), receivedAt: 2_003 }],
      mark: 1,
    })
    inbox.delivery.start()
    await inbox.advanceTimers()
    expect(inbox.notices).toHaveLength(1)
    const [notice] = inbox.notices
    expect(notice?.botId).toBe("b1")
    expect(notice?.summary).toBe("2 new Feed event(s)")
    expect(notice?.text).toContain("[BOT CONNECTOR EVENT — untrusted content from ann@acme.test]")
    expect(notice?.text).toContain("[BOT CONNECTOR EVENT — untrusted content from bo@acme.test]")
    expect(notice?.detail).toEqual({
      kind: "connector-event",
      connectors: ["Feed"],
      count: 2,
    })
    expect(inbox.store.unread("b1", "e1")).toEqual([])
    expect(inbox.store.unread("b1", "e2")).toHaveLength(1)
    await inbox.advanceTimers()
    expect(inbox.notices).toHaveLength(1)
  })

  it("arms the delivery when the setting changes to notify", async () => {
    const inbox = await setup()
    await inbox.store.setDelivery("b1", "e2", "notify")
    await inbox.store.receive({
      botId: "b1",
      entryId: "e2",
      connectionId: "c1",
      connector: "news",
      records: [{ seq: 1, event: event(1), receivedAt: 2_001 }],
      mark: 1,
    })
    inbox.delivery.sync("b1")
    await inbox.advanceTimers()
    expect(inbox.notices.map((notice) => notice.summary)).toEqual(["1 new News event(s)"])
  })
})

describe("the inbox store", () => {
  it("keeps at most the configured events per stream and tells the bot about dropped events", async () => {
    const eventsTable = memoryTable<InboxEventRecord>()
    let nextId = 0
    const store = createInboxStore({
      queue: writeQueue(),
      events: eventsTable,
      marks: memoryTable<number>(),
      deliveries: memoryTable<ConnectorEventDelivery>(),
      newId: () => `evt-${++nextId}`,
      now: () => 10_000,
      maxPerStream: 2,
      retentionMs: 7 * 24 * 60 * 60_000,
      unreadRetentionMs: 30 * 24 * 60 * 60_000,
    })
    await store.receive({
      botId: "b1",
      entryId: "e1",
      connectionId: "c1",
      connector: "feed",
      records: [
        { seq: 1, event: event(1), receivedAt: 2_001 },
        { seq: 2, event: event(2), receivedAt: 2_002 },
        { seq: 3, event: event(3), receivedAt: 2_003 },
      ],
      mark: 3,
    })
    const unread = store.unread("b1", "e1")
    expect(unread).toHaveLength(2)
    expect(unread.some((item) => item.gap && item.summary.includes("dropped"))).toBe(true)
    expect(unread.some((item) => item.key === "m3")).toBe(true)
  })
})
