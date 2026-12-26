import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  InboxGroupsFace,
  InboxGroupsSource,
  InboxVisibilityFace,
  SessionIdsSource,
} from "../src/client/dsh/inbox"
import type { BotsFace } from "../src/client/face"
import type { FilesFace } from "../src/client/files/files-face"
import type { DshSettingsPageFace } from "../src/client/global-settings/DshSettingsPage"
import type { GlobalSettingsScreenFace } from "../src/client/global-settings/GlobalSettingsScreen"
import { apply } from "../src/client/index"
import type { RegistrationStatus } from "../src/client/session-classification"
import { SETTINGS_SECTION } from "../src/client/settings/builtin"
import type { SettingsScreenFace } from "../src/client/settings/SettingsScreen"
import type { ShellFace } from "../src/client/shell/face"
import { ShellRoot } from "../src/client/shell/ShellRoot"
import { BOT_FILE_TAB_ID } from "../src/client/sidebar/file-tab"
import { RefusedFileTab } from "../src/client/sidebar/RefusedFileTab"
import { SessionRightbar } from "../src/client/sidebar/SessionRightbar"
import { APPROVAL_DETAIL_PRIORITY, BOT_SESSION_PRIORITY } from "../src/client/slot-priority"
import type {
  ClientContext,
  Observable,
  PendingInteraction,
  RemoteContribution,
  SessionListState,
  SessionSummary,
  WorkspaceSnapshot,
} from "../src/client/types"
import { MANAGED_WAIT_DOCK_ID, MANAGED_WAIT_DOCK_ORDER } from "../src/client/wiring/managed-waits"
import { ApprovalDetail } from "../src/client/workspace-connectors/ApprovalDetail"
import type { WorkspaceConnectorToolsState } from "../src/client/workspace-connectors/tools"
import type { BotsSnapshot, BotView } from "../src/shared/bots"
import type { BotChannelsSnapshot } from "../src/shared/channels"
import type { BotDirectoryListing } from "../src/shared/files"
import type { BotInteractionsSnapshot } from "../src/shared/interactions"
import type { NotifyMuteFace, NotifyMuteRule } from "../src/shared/notify-mute"
import { botPresetId } from "../src/shared/preset"
import { REMOTE_PACKAGE } from "../src/shared/remote-contract"

function value<T>(initial: T): Observable<T> & { set(next: T): void } {
  let current = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(next) {
      current = next
      for (const listener of [...listeners]) listener()
    },
  }
}

function channel() {
  const queue: BotsSnapshot[] = []
  let wake: (() => void) | undefined
  let closed = false
  return {
    push(snapshot: BotsSnapshot) {
      queue.push(snapshot)
      wake?.()
    },
    handle: {
      async *[Symbol.asyncIterator]() {
        while (!closed) {
          const next = queue.shift()
          if (next !== undefined) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
      dispose() {
        closed = true
        wake?.()
      },
    },
  }
}

const bot: BotView = {
  id: "x",
  name: "Bot x",
  avatar: { kind: "character", character: "capsule", color: "#6366F1" },
  mainSessionId: "m1",
  mainStartedAt: 0,
  sessionIds: ["s1"],
  formerMainIds: [],
  toolExecution: "native",
  timezone: "UTC",
  busyDelivery: "steer",
  createdAt: 0,
}

const LISTED: BotsSnapshot = { bots: [bot], pending: [], preparingSessionIds: [] }

const summary = (id: string, agentPreset: string | null): SessionSummary => ({
  id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
  projectionValues: { agentPreset },
})

const sessionList = (presets: Readonly<Record<string, string | null>>): SessionListState => ({
  phase: "ready",
  ids: Object.keys(presets),
  byId: Object.fromEntries(
    Object.entries(presets).map(([id, preset]) => [id, summary(id, preset)]),
  ),
})

interface Registration {
  options: Record<string, unknown>
  component: unknown
  live: boolean
}

function injectedBy<T>(registration: Registration | undefined): T {
  if (registration === undefined) throw new Error("not registered")
  return (registration.options.inject as () => T)()
}

interface FakeOptions {
  sidebar?: boolean
  inbox?: InboxVisibilityFace
  inboxGroups?: InboxGroupsFace
  notifyMute?: NotifyMuteFace
  mountFailure?: Error
}

function typertRemote(faces: Readonly<Record<string, unknown>>, failure?: Error) {
  const contributions: RemoteContribution[] = []
  const services = new Map<string, unknown>()
  return {
    contributions,
    get: (name: string) => services.get(name),
    remote: {
      async $mount(contribution: RemoteContribution) {
        if (failure !== undefined) throw failure
        contributions.push(contribution)
        for (const { namespace } of contribution.descriptors) {
          services.set(`remote.${namespace}`, faces[namespace])
        }
        return async () => {}
      },
    },
  }
}

const SINGLE = new Set([
  "main.conversation",
  "rightbar.session",
  "conversation.session.header.corner",
  "conversation.input.model",
  "conversation.input.permission",
])

const priorityOf = (options: Record<string, unknown>) => Number(options.priority ?? 0)

const refusedBy = (name: string, registrant: string) =>
  `single slot "${name}" already has a registration at priority ${BOT_SESSION_PRIORITY} (registered by ${registrant})`

function fakeContext(options: FakeOptions = {}) {
  const cleanups: (() => void)[] = []
  const registrations: Registration[] = []
  const attempts: Record<string, unknown>[] = []
  const stream = channel()
  const current = value<{ key?: unknown }>({})
  const pendingInteractions = value<ReadonlyMap<string, PendingInteraction>>(new Map())
  const sessions = value<SessionListState>({ phase: "pending", ids: [], byId: {} })
  const workspaces = value<WorkspaceSnapshot>({
    phase: "pending",
    items: [],
    archivedSessionIds: [],
  })
  const generation = value<object | undefined>({})
  const listing: BotDirectoryListing = {
    path: "",
    entries: [{ name: "notes.md", type: "file" }],
    truncated: false,
  }
  const botFiles = { list: vi.fn(async () => ({ ok: true as const, value: listing })) }
  const channelsSnapshot: BotChannelsSnapshot = { botId: "x", channels: [] }
  const botChannels = {
    watch: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield channelsSnapshot
      },
    })),
    configure: vi.fn(),
  }
  const interactionWatches: string[] = []
  const interactionSnapshot: BotInteractionsSnapshot = {
    sessionId: "m1",
    open: [
      {
        interaction: {
          id: "i1",
          kind: "approval",
          subject: "bash",
          question: { en: "Run it?" },
          actions: ["allow-once", "reject"],
          delegated: false,
        },
      },
    ],
    closed: [],
    channelNames: {},
  }
  const botConnectors = {
    watch: vi.fn((botId: string) => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { botId, connectors: [] }
        await new Promise(() => {})
      },
    })),
  }
  const botConnectorActions = {
    watch: vi.fn((botId: string) => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { botId, actions: [] }
        await new Promise(() => {})
      },
    })),
    watchWaiting: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { waiting: { x: 2 } }
        await new Promise(() => {})
      },
    })),
    decide: vi.fn(async () => ({
      ok: true as const,
      value: { accepted: false, reason: "not-found" },
    })),
  }
  const botConnections = {
    watch: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { providers: [], connections: [], attempts: [] }
        await new Promise(() => {})
      },
    })),
  }
  const botMcpServers = {
    watch: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { available: false, servers: [] }
        await new Promise(() => {})
      },
    })),
  }
  const botWeb = {
    watch: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        await new Promise(() => {})
      },
    })),
  }
  const botManagedSessions = {
    watch: vi.fn(() => ({
      dispose() {},
      async *[Symbol.asyncIterator]() {
        yield { sessions: [] }
        await new Promise(() => {})
      },
    })),
  }
  const botInteractions = {
    watch: vi.fn((sessionId: string) => {
      interactionWatches.push(sessionId)
      return {
        dispose() {},
        async *[Symbol.asyncIterator]() {
          yield { ...interactionSnapshot, sessionId }
          await new Promise(() => {})
        },
      }
    }),
    answer: vi.fn(async () => ({ ok: true as const, value: { accepted: true as const } })),
    hold: vi.fn(),
  }
  const pending: {
    interaction: { key: string; kind: string; sessionId: string }
    live: boolean
  }[] = []
  const layoutToggles = vi.fn()
  const registerPendingInteraction = vi.fn(
    () => (interaction: { key: string; kind: string; sessionId: string }) => {
      const entry = { interaction, live: true }
      pending.push(entry)
      return () => {
        entry.live = false
      }
    },
  )
  const typert = typertRemote(
    {
      bots: { watch: () => stream.handle },
      botFiles,
      botChannels,
      botInteractions,
      botConnectors,
      botConnectorActions,
      botConnections,
      botMcpServers,
      botConnectorStreams: { open: vi.fn() },
      botWeb,
      botManagedSessions,
      botWorkspaces: {
        watch: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { grants: [], workspaces: [] }
            await new Promise(() => {})
          },
        })),
      },
      botMains: { watch: vi.fn(), watchDefaults: vi.fn() },
      botHeartbeat: { watch: vi.fn() },
      botMainView: { watch: vi.fn() },
      botMainInput: { watch: vi.fn() },
      botSkills: { watch: vi.fn() },
      botSettings: { watch: vi.fn() },
      botNotes: { watch: vi.fn() },
      botEnvironment: { watch: vi.fn() },
      botEnvironmentHost: { watch: vi.fn() },
      botOnboarding: {
        watch: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { version: "0.3.0", welcome: { status: "done" }, releaseNotes: [] }
            await new Promise(() => {})
          },
        })),
      },
      botVaults: {
        watch: vi.fn(() => ({
          async *[Symbol.asyncIterator]() {
            yield { providers: [], accounts: [], openIncidents: {} }
            await new Promise(() => {})
          },
          dispose() {},
        })),
        watchBot: vi.fn(),
      },
      botSenders: {
        watch: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { accounts: [] }
            await new Promise(() => {})
          },
        })),
        watchBot: vi.fn((botId: string) => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { botId, inquiries: [] }
            await new Promise(() => {})
          },
        })),
        watchWaiting: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { waiting: {} }
            await new Promise(() => {})
          },
        })),
      },
      botGroups: {
        watch: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { groups: [] }
            await new Promise(() => {})
          },
        })),
      },
      botSpaces: {},
      botFeedback: {},
      workspaceConnectors: {
        watchTools: vi.fn(() => ({
          dispose() {},
          async *[Symbol.asyncIterator]() {
            yield { tools: ["wiki_edit"] }
            await new Promise(() => {})
          },
        })),
      },
    },
    options.mountFailure,
  )
  const tabTypes: { id: string; canOpen(address: string): boolean }[] = []
  const sidebarRight = { closeIn: vi.fn(), tabDomain: { occurrence: vi.fn() } }
  const sidebarRightTabs = {
    register(definition: { id: string; canOpen(address: string): boolean }) {
      tabTypes.push(definition)
      return () => {
        tabTypes.splice(tabTypes.indexOf(definition), 1)
      }
    },
  }
  const listeners = new Map<string, Set<() => void>>()
  const notify = (key: string) => {
    queueMicrotask(() => {
      for (const listener of [...(listeners.get(key) ?? [])]) listener()
    })
  }
  const register = (options_: Record<string, unknown>, component: unknown) => {
    const name = String(options_.name)
    if (options_.priority !== undefined) attempts.push(options_)
    const priority = priorityOf(options_)
    const held = SINGLE.has(name)
      ? registrations.find(
          (item) =>
            item.live && item.options.name === name && priorityOf(item.options) === priority,
        )
      : undefined
    if (held !== undefined) {
      const by =
        held.options.registrant === undefined
          ? ""
          : ` (registered by ${String(held.options.registrant)})`
      throw new Error(
        `single slot "${name}" already has a registration at priority ${priority}${by}`,
      )
    }
    const registration = { options: options_, component, live: true }
    registrations.push(registration)
    notify(name)
    return () => {
      registration.live = false
      notify(name)
    }
  }
  const ctx = {
    effect(effect: () => (() => void) | undefined) {
      const cleanup = effect()
      if (cleanup !== undefined) cleanups.push(cleanup)
    },
    get: typert.get,
    slots: {
      inject: (_key: string, register: () => () => void) => register(),
      register,
      entriesOfSlot(key: string) {
        const live = registrations
          .filter((item) => item.live && item.options.name === key)
          .map(
            (item) =>
              ({ ...item.options, component: item.component }) as {
                component: unknown
                priority?: number
                store?: unknown
              },
          )
        if (!SINGLE.has(key)) return live
        const head = [...live].sort((x, y) => priorityOf(x) - priorityOf(y))[0]
        return head === undefined ? [] : [head]
      },
      subscribe(key: string, listener: () => void) {
        const set = listeners.get(key) ?? new Set()
        set.add(listener)
        listeners.set(key, set)
        return () => {
          set.delete(listener)
        }
      },
    },
    inject(
      deps: readonly string[],
      callback: (child: ClientContext & Record<string, unknown>) => void,
    ) {
      if (deps.includes("inboxVisibility")) {
        expect(deps).toEqual(["inboxVisibility"])
        if (options.inbox !== undefined) callback({ ...ctx, inboxVisibility: options.inbox })
        return
      }
      if (deps.includes("inboxGroups")) {
        expect(deps).toEqual(["inboxGroups"])
        if (options.inboxGroups !== undefined) {
          callback({ ...ctx, inboxGroups: options.inboxGroups })
        }
        return
      }
      if (deps.includes("notifyMute")) {
        expect(deps).toEqual(["notifyMute"])
        if (options.notifyMute !== undefined) callback({ ...ctx, notifyMute: options.notifyMute })
        return
      }
      if (!options.sidebar) return
      expect(deps).toEqual(["sidebarRight", "sidebarRightTabs"])
      callback({ ...ctx, sidebarRight, sidebarRightTabs })
    },
    locale: {
      register: () => () => {},
      bind: () => (key: string) => key,
      resolveText: (text: { readonly en: string }) => text.en,
      getSnapshot: () => ({ active: "en", locales: [{ id: "en", label: "English" }] }),
    },
    contextMenus: { active: value(null), register: () => () => {}, open() {}, close() {} },
    remote: typert.remote,
    connection: { generation },
    sessions: {
      list: sessions,
      create: async () => "",
      retain: vi.fn((target: string | { readonly childSessionId: string }) => ({
        sessionId: typeof target === "string" ? target : target.childSessionId,
        release() {},
      })),
      subagentAddress: () => undefined,
    },
    workspaces: { list: workspaces },
    uiWorkspace: {
      openSession() {},
      openWorkspace: async () => {},
      startSession() {},
      archiveSession: async () => {},
      unarchiveSession: async () => {},
    },
    uiSession: { adapter: { current }, pendingInteractions, registerPendingInteraction },
    layout: {
      toggleSidebar: layoutToggles,
      panelInfo: value({ activePanelId: null }),
      selectPanel() {},
      closeRightbar() {},
    },
  } satisfies ClientContext
  const named = (name: string) =>
    registrations.filter((registration) => registration.options.name === name)
  const shells = () => named("main.conversation")
  const live = () => shells().filter((registration) => registration.live)
  const registerDsh = (store: object) => {
    const offs = [
      register({ name: "rightbar.session", store }, "RightbarSeat"),
      register({ name: "conversation.session.header.corner", store }, "ExpandButton"),
    ]
    return () => {
      for (const off of offs) off()
    }
  }
  const section = () => injectedBy<BotsFace>(named("sidebar.session.action")[0])
  const shellFace = () => injectedBy<ShellFace>(live()[0])
  const lockdowns = () =>
    named("rightbar.session").filter((item) => item.live && item.component === SessionRightbar)
  return {
    ctx,
    typert,
    botFiles,
    botChannels,
    botConnectors,
    botConnectorActions,
    channelsSnapshot,
    botInteractions,
    interactionWatches,
    pending,
    registerPendingInteraction,
    pendingInteractions,
    layoutToggles,
    registerDsh,
    tabTypes,
    named,
    attempts,
    stream,
    current,
    sessions,
    workspaces,
    generation,
    shells,
    live,
    section,
    shellFace,
    lockdowns,
    dispose: () => {
      for (const cleanup of cleanups.reverse()) cleanup()
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const stubBrowser = (storage: Map<string, string>) => {
  vi.stubGlobal("document", {
    createElement: () => ({ dataset: {}, textContent: "", remove() {} }),
    head: { append() {} },
    body: { children: [] },
    querySelector: () => null,
  })
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, text: string) => storage.set(key, text),
  })
}

describe("client apply(): the bot session shell", () => {
  let storage: Map<string, string>
  beforeEach(() => {
    storage = new Map()
    stubBrowser(storage)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("holds main.conversation at the bot session priority while the main view shows a bot or unclassified session", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    expect(fake.live()).toHaveLength(1)
    expect(fake.shellFace().classification.getSnapshot()).toEqual({ kind: "unknown" })

    fake.current.set({ key: "m1" })
    expect(fake.live()).toHaveLength(1)
    const [shell] = fake.live()
    expect(shell?.component).toBe(ShellRoot)
    expect(shell?.options).toMatchObject({
      name: "main.conversation",
      priority: BOT_SESSION_PRIORITY,
      locale: "bot-core",
      children: {
        "bot-core.connector.panel": { kind: "keyed", scope: "session" },
        "bot-core.managed-wait.card": { kind: "single", scope: "session" },
      },
    })
    expect(Object.keys(fake.shellFace()).sort()).toEqual(
      [
        "actionsWidth",
        "approvals",
        "bots",
        "classification",
        "clearError",
        "connectorPanels",
        "environmentOf",
        "files",
        "incidents",
        "inquiries",
        "lockdownNotice",
        "mainView",
        "managedWaits",
        "menu",
        "notes",
        "openSettings",
        "panels",
        "pending",
        "popoverHost",
        "popovers",
        "progress",
        "reconnectNow",
        "rightbarRegistration",
        "settingsStack",
        "status",
      ].sort(),
    )
    expect(fake.shellFace().classification.getSnapshot()).toEqual({ kind: "unknown" })

    fake.stream.push(LISTED)
    await settle()
    expect(fake.shellFace().classification.getSnapshot()).toMatchObject({
      kind: "bot",
      bot,
      source: "bots",
    })

    fake.current.set({ key: "s1" })
    expect(fake.shells()).toHaveLength(1)
    fake.current.set({ key: "w1" })
    expect(fake.live()).toEqual([])
    fake.current.set({ key: "m1" })
    expect(fake.live()).toHaveLength(1)
    expect(fake.section().registrations.shell.getSnapshot()).toEqual({ state: "active" })

    expect([...storage.keys()]).toEqual([])
    fake.dispose()
    expect(fake.live()).toEqual([])
  })

  const COMPOSER_SEATS = [
    { seat: "modelSeat", slot: "conversation.input.model", dsh: "ModelSelect" },
    { seat: "permissionSeat", slot: "conversation.input.permission", dsh: "PermissionSelect" },
  ] as const

  for (const { seat, slot, dsh } of COMPOSER_SEATS) {
    it(`empties the composer's ${slot} seat over DSH's control while the main view shows a bot session`, async () => {
      const fake = fakeContext()
      apply(fake.ctx)
      fake.ctx.slots.register({ name: slot }, dsh)
      const head = () => fake.ctx.slots.entriesOfSlot(slot)[0]
      fake.current.set({ key: "m1" })
      fake.stream.push(LISTED)
      await settle()
      expect(head()).toMatchObject({ name: slot, priority: BOT_SESSION_PRIORITY })
      expect(head()?.component).not.toBe(dsh)
      expect(fake.section().registrations[seat].getSnapshot()).toEqual({ state: "active" })

      fake.current.set({ key: "w1" })
      expect(head()?.component).toBe(dsh)
      expect(fake.section().registrations[seat].getSnapshot()).toEqual({ state: "idle" })
      fake.current.set({ key: "s1" })
      expect(head()?.priority).toBe(BOT_SESSION_PRIORITY)
      fake.dispose()
      expect(head()?.component).toBe(dsh)
    })

    for (const order of ["before", "after"] as const) {
      it(`empties the ${slot} seat over a plugin's replacement held at -100, registered ${order} bot-core`, async () => {
        const fake = fakeContext()
        const holdReplacement = () =>
          fake.ctx.slots.register({ name: slot, priority: -100, registrant: "WC" }, "PluginControl")
        fake.ctx.slots.register({ name: slot }, dsh)
        if (order === "before") holdReplacement()
        apply(fake.ctx)
        fake.current.set({ key: "m1" })
        fake.stream.push(LISTED)
        await settle()
        if (order === "after") holdReplacement()
        const head = () => fake.ctx.slots.entriesOfSlot(slot)[0]
        expect(head()).toMatchObject({ priority: BOT_SESSION_PRIORITY })
        expect(fake.section().registrations[seat].getSnapshot()).toEqual({ state: "active" })

        fake.current.set({ key: "w1" })
        expect(head()?.component).toBe("PluginControl")
        fake.current.set({ key: "s1" })
        expect(head()).toMatchObject({ priority: BOT_SESSION_PRIORITY })
        expect(fake.section().registrations[seat].getSnapshot()).toEqual({ state: "active" })
        fake.dispose()
        expect(head()?.component).toBe("PluginControl")
      })
    }

    it(`reports a refused ${slot} seat without touching the other composer seat`, async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      const fake = fakeContext()
      fake.ctx.slots.register(
        { name: slot, priority: BOT_SESSION_PRIORITY, registrant: "WC" },
        "PluginControl",
      )
      apply(fake.ctx)
      fake.current.set({ key: "m1" })
      fake.stream.push(LISTED)
      await settle()
      expect(fake.section().registrations[seat].getSnapshot()).toEqual({
        state: "refused",
        error: refusedBy(slot, "WC"),
      })
      expect(error).toHaveBeenCalledTimes(1)
      for (const other of COMPOSER_SEATS.filter((item) => item.seat !== seat)) {
        expect(fake.section().registrations[other.seat].getSnapshot()).toEqual({ state: "active" })
      }
      fake.dispose()
    })
  }

  it("takes DSH's queue entry out of the dock on the current Main only", async () => {
    const fake = fakeContext()
    fake.ctx.slots.register(
      { name: "conversation.input.dock", id: "queue", order: 20 },
      "QueueDock",
    )
    fake.ctx.slots.register({ name: "conversation.input.dock", id: "goal", order: 10 }, "GoalBar")
    apply(fake.ctx)
    const entries = () =>
      fake.ctx.slots.entriesOfSlot("conversation.input.dock") as unknown as {
        id: string
        priority?: number
      }[]
    fake.stream.push(LISTED)
    fake.current.set({ key: "w1" })
    await settle()
    expect(entries().map((entry) => entry.id)).toEqual(["queue", "goal"])
    expect(fake.section().registrations.queueDock.getSnapshot()).toEqual({ state: "idle" })

    fake.current.set({ key: "m1" })
    expect(
      entries().filter((entry) => entry.id === "queue" && entry.priority === BOT_SESSION_PRIORITY),
    ).toMatchObject([{ id: "queue", order: 20 }])
    expect(entries().map((entry) => entry.id)).toContain("goal")
    expect(fake.section().registrations.queueDock.getSnapshot()).toEqual({ state: "active" })

    fake.current.set({ key: "s1" })
    expect(entries().filter((entry) => entry.priority === BOT_SESSION_PRIORITY)).toEqual([])
    expect(fake.section().registrations.queueDock.getSnapshot()).toEqual({ state: "idle" })
    fake.dispose()
  })

  it("places the waiting cards dock above the input on the current Main only", async () => {
    const fake = fakeContext()
    fake.ctx.slots.register(
      { name: "conversation.input.dock", id: "queue", order: 20 },
      "QueueDock",
    )
    fake.ctx.slots.register({ name: "conversation.input.dock", id: "todo", order: 0 }, "TodoDock")
    apply(fake.ctx)
    const entries = () =>
      fake.ctx.slots.entriesOfSlot("conversation.input.dock") as unknown as {
        id: string
        order?: number
        priority?: number
        children?: Record<string, unknown>
      }[]
    const managed = () => entries().find((entry) => entry.id === MANAGED_WAIT_DOCK_ID)
    fake.stream.push(LISTED)
    fake.current.set({ key: "w1" })
    await settle()
    expect(managed()).toBeUndefined()
    expect(fake.section().registrations.managedWaits.getSnapshot()).toEqual({ state: "idle" })

    fake.current.set({ key: "m1" })
    expect(managed()).toMatchObject({
      order: MANAGED_WAIT_DOCK_ORDER,
      priority: BOT_SESSION_PRIORITY,
    })
    expect(managed()?.children).toBeUndefined()
    expect(MANAGED_WAIT_DOCK_ORDER).toBeGreaterThan(20)
    expect(fake.section().registrations.managedWaits.getSnapshot()).toEqual({ state: "active" })

    fake.current.set({ key: "s1" })
    expect(managed()).toBeUndefined()
    expect(fake.section().registrations.managedWaits.getSnapshot()).toEqual({ state: "idle" })
    fake.dispose()
  })

  it("takes the shell and the right sidebar over plugins that replace them at -100", async () => {
    const fake = fakeContext({ sidebar: true })
    fake.registerDsh({ create() {} })
    for (const name of ["main.conversation", "rightbar.session"]) {
      fake.ctx.slots.register({ name, priority: -100, registrant: "WC" }, `Plugin ${name}`)
    }
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    const head = (name: string) => fake.ctx.slots.entriesOfSlot(name)[0]?.component
    expect(head("main.conversation")).toBe(ShellRoot)
    expect(head("rightbar.session")).toBe(SessionRightbar)
    expect(fake.section().registrations.shell.getSnapshot()).toEqual({ state: "active" })
    expect(fake.section().registrations.rightbar.getSnapshot()).toEqual({ state: "active" })

    fake.current.set({ key: "w1" })
    expect(head("main.conversation")).toBe("Plugin main.conversation")
    expect(head("rightbar.session")).toBe("Plugin rightbar.session")
    fake.dispose()
  })

  it("leaves a genuinely blank home to DSH once its lists have arrived without a session", () => {
    const fake = fakeContext()
    apply(fake.ctx)
    expect(fake.live()).toHaveLength(1)
    fake.sessions.set(sessionList({}))
    expect(fake.live()).toHaveLength(1)
    fake.workspaces.set({ phase: "ready", items: [], archivedSessionIds: [] })
    expect(fake.live()).toEqual([])
    fake.dispose()
  })

  it("classifies from the agent preset until the bots list arrives, which then decides", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    fake.sessions.set(sessionList({ m1: null, w1: null, w2: botPresetId("x") }))

    fake.current.set({ key: "m1" })
    expect(fake.live()).toEqual([])
    fake.current.set({ key: "w2" })
    expect(fake.live()).toHaveLength(1)
    expect(fake.shellFace().classification.getSnapshot()).toEqual({
      kind: "bot",
      botId: "x",
      bot: undefined,
      source: "preset",
    })
    fake.current.set({ key: "w1" })
    expect(fake.live()).toEqual([])

    fake.stream.push(LISTED)
    await settle()
    fake.current.set({ key: "w2" })
    expect(fake.live()).toEqual([])
    fake.current.set({ key: "m1" })
    expect(fake.live()).toHaveLength(1)
    fake.dispose()
  })

  it("tries the bot session priority once: a refusal is logged, final, and shown in the Bots section", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const fake = fakeContext()
    fake.ctx.slots.register(
      { name: "main.conversation", priority: BOT_SESSION_PRIORITY, registrant: "Other" },
      "OtherShell",
    )
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    expect(fake.live().filter((item) => item.component === ShellRoot)).toEqual([])
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0]?.[0])).toContain(`priority ${BOT_SESSION_PRIORITY}`)
    const status = fake.section().registrations.shell.getSnapshot()
    expect(status).toEqual({ state: "refused", error: refusedBy("main.conversation", "Other") })

    fake.current.set({ key: "w1" })
    fake.current.set({ key: "s1" })
    const tried = fake.attempts.filter(
      (options) => options.name === "main.conversation" && options.registrant === undefined,
    )
    expect(tried.map((options) => options.priority)).toEqual([BOT_SESSION_PRIORITY])
    fake.dispose()
  })

  it("locks the right sidebar of a bot session with the header corner's store handle", async () => {
    const handle = { create() {} }
    const fake = fakeContext({ sidebar: true })
    fake.registerDsh(handle)
    apply(fake.ctx)
    expect(fake.tabTypes.map((type) => type.id)).toEqual([BOT_FILE_TAB_ID])
    const [tab] = fake.named("sidebar.right.pane.tab")
    expect(tab?.component).toBe(RefusedFileTab)
    expect(tab?.options.inject).toBeUndefined()

    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    expect(fake.lockdowns()).toHaveLength(1)
    expect(fake.lockdowns()[0]?.options).toMatchObject({
      priority: BOT_SESSION_PRIORITY,
      store: handle,
      locale: "bot-core",
    })
    const inject = fake.lockdowns()[0]?.options.inject as () => Record<string, unknown>
    expect(Object.keys(inject()).sort()).toEqual([
      "classify",
      "closeColumn",
      "handle",
      "lockdown",
      "openExternal",
      "sidebar",
      "viewer",
    ])
    expect(inject().handle).toBe("present")
    expect(fake.shellFace().files.linksAvailable.getSnapshot()).toBe(true)
    expect(fake.section().registrations.rightbar.getSnapshot()).toEqual({ state: "active" })
    const [type] = fake.tabTypes
    expect(type?.canOpen("dsh-resource://file/session/s1/a.md")).toBe(true)
    expect(type?.canOpen("dsh-resource://file/session/w1/a.md")).toBe(false)

    fake.current.set({ key: "w1" })
    expect(fake.lockdowns()).toEqual([])
    fake.current.set({ key: "m1" })
    expect(fake.lockdowns()[0]?.options.store).toBe(handle)
    fake.dispose()
    expect(fake.tabTypes).toEqual([])
    expect(fake.lockdowns()).toEqual([])
  })

  it("picks up DSH's store handle registered after bot-core, and a new one when DSH re-registers", async () => {
    const fake = fakeContext({ sidebar: true })
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    expect(fake.lockdowns()).toHaveLength(1)
    expect(fake.lockdowns()[0]?.options.store).toBeUndefined()
    const files = (): FilesFace => fake.shellFace().files
    expect(files().linksAvailable.getSnapshot()).toBe(false)

    const first = { create() {} }
    const offDsh = fake.registerDsh(first)
    await settle()
    expect(fake.lockdowns()).toHaveLength(1)
    expect(fake.lockdowns()[0]?.options).toMatchObject({
      store: first,
      priority: BOT_SESSION_PRIORITY,
    })
    expect(files().linksAvailable.getSnapshot()).toBe(true)

    offDsh()
    const second = { create() {} }
    fake.registerDsh(second)
    await settle()
    expect(fake.lockdowns()).toHaveLength(1)
    expect(fake.lockdowns()[0]?.options.store).toBe(second)
    fake.dispose()
    expect(fake.lockdowns()).toEqual([])
  })

  it("fails closed without DSH's store handle: the sidebar stays ours and links say they cannot open", async () => {
    const fake = fakeContext({ sidebar: true })
    fake.ctx.slots.register({ name: "rightbar.session" }, "RightbarSeat")
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    expect(fake.lockdowns()).toHaveLength(1)
    const [lockdown] = fake.lockdowns()
    expect(lockdown?.options.store).toBeUndefined()
    expect(injectedBy<{ handle: string }>(lockdown).handle).toBe("missing")
    expect(fake.shellFace().files.linksAvailable.getSnapshot()).toBe(false)
    fake.dispose()
  })

  it("shows a refused lockdown in the shell and the Bots section, with links unavailable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const fake = fakeContext({ sidebar: true })
    fake.registerDsh({ create() {} })
    fake.ctx.slots.register(
      { name: "rightbar.session", priority: BOT_SESSION_PRIORITY, registrant: "Other" },
      "OtherRightbar",
    )
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    const refused: RegistrationStatus = {
      state: "refused",
      error: refusedBy("rightbar.session", "Other"),
    }
    expect(fake.shellFace().rightbarRegistration.getSnapshot()).toEqual(refused)
    expect(fake.section().registrations.rightbar.getSnapshot()).toEqual(refused)
    expect(fake.shellFace().files.linksAvailable.getSnapshot()).toBe(false)
    expect(error).toHaveBeenCalledTimes(1)
    fake.dispose()
  })

  it("leaves the right sidebar alone without DSH's sidebar services", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    fake.current.set({ key: "m1" })
    fake.stream.push(LISTED)
    await settle()
    expect(fake.named("rightbar.session")).toEqual([])
    expect(fake.live()).toHaveLength(1)
    expect(fake.shellFace().files.linksAvailable.getSnapshot()).toBe(false)
    expect(fake.section().registrations.rightbar.getSnapshot()).toEqual({ state: "idle" })
    fake.dispose()
  })

  it("hides the bot sessions from the inbox plugin until bot-core unloads", async () => {
    const off = vi.fn()
    const hide = vi.fn((_source: SessionIdsSource) => off)
    const fake = fakeContext({ inbox: { hide } })
    apply(fake.ctx)
    expect(hide).toHaveBeenCalledTimes(1)
    const source = hide.mock.calls[0]?.[0]
    if (source === undefined) throw new Error("hide was not called")
    expect(source.getSnapshot().size).toBe(0)
    fake.stream.push(LISTED)
    await settle()
    expect([...source.getSnapshot()].sort()).toEqual(["m1", "s1"])
    expect(off).not.toHaveBeenCalled()
    fake.dispose()
    expect(off).toHaveBeenCalledTimes(1)
  })

  it("groups the managed Workspace sessions in the inbox plugin until bot-core unloads", async () => {
    const off = vi.fn()
    const group = vi.fn((_source: InboxGroupsSource) => off)
    const fake = fakeContext({ inboxGroups: { group } })
    apply(fake.ctx)
    expect(group).toHaveBeenCalledTimes(1)
    const source = group.mock.calls[0]?.[0]
    if (source === undefined) throw new Error("group was not called")
    expect(source.getSnapshot()).toEqual([])
    expect(off).not.toHaveBeenCalled()
    fake.dispose()
    expect(off).toHaveBeenCalledTimes(1)
  })

  it("mutes the bot sessions in the notify plugin until bot-core unloads", async () => {
    const off = vi.fn()
    const mute = vi.fn((_rule: NotifyMuteRule) => off)
    const fake = fakeContext({ notifyMute: { mute } })
    apply(fake.ctx)
    expect(mute).toHaveBeenCalledTimes(1)
    const rule = mute.mock.calls[0]?.[0]
    if (rule === undefined) throw new Error("mute was not called")
    expect(rule.kinds).toEqual(["question", "plan-review", "completion"])
    fake.stream.push(LISTED)
    await settle()
    expect([...rule.sessions.getSnapshot()].sort()).toEqual(["m1", "s1"])
    expect(off).not.toHaveBeenCalled()
    fake.dispose()
    expect(off).toHaveBeenCalledTimes(1)
  })
})

describe("client apply(): bot-core's Remote", () => {
  beforeEach(() => stubBrowser(new Map()))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("follows the shown bot session's interactions and takes the composer seat above DSH's cards", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    fake.stream.push(LISTED)
    await settle()
    expect(fake.registerPendingInteraction).toHaveBeenCalledTimes(1)
    const [[precedence]] = fake.registerPendingInteraction.mock.calls as unknown as [[() => number]]
    expect(precedence()).toBeGreaterThan(2)
    expect(fake.interactionWatches).toEqual([])
    fake.current.set({ key: "m1" })
    await settle()
    expect(fake.interactionWatches).toEqual(["m1"])
    const live = fake.pending.filter((entry) => entry.live)
    expect(live.map((entry) => entry.interaction)).toEqual([
      expect.objectContaining({
        kind: "bot-core.interaction",
        sessionId: "m1",
        interactionId: "i1",
      }),
    ])
    const [composer] = fake.named("conversation.composer")
    const select = composer?.options.select as (owner: object) => unknown
    expect(select({ sessionId: "m1", pendingInteraction: live[0]?.interaction })).toBe(
      live[0]?.interaction,
    )
    expect(select({ sessionId: "m1", pendingInteraction: { kind: "question" } })).toBeNull()
    expect(composer?.options.priority).toBe(BOT_SESSION_PRIORITY)
    fake.current.set({ key: "w1" })
    await settle()
    expect(fake.pending.filter((entry) => entry.live)).toEqual([])
    fake.dispose()
  })

  it("draws the arguments of a Workspace connector call in DSH's approval card, with the Host's tool names", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    await settle()
    const [detail] = fake.named("conversation.approval.detail")
    expect(detail?.component).toBe(ApprovalDetail)
    expect(detail?.options.priority).toBe(APPROVAL_DETAIL_PRIORITY)
    const { tools } = injectedBy<{ tools: Observable<WorkspaceConnectorToolsState> }>(detail)
    expect(tools.getSnapshot()).toEqual({ status: "ready", tools: new Set(["wiki_edit"]) })
    fake.dispose()
  })

  it("mounts one contribution carrying the bots, botFiles and botChannels namespaces, read by the section and the viewer", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    await settle()
    expect(fake.typert.contributions).toHaveLength(1)
    const [contribution] = fake.typert.contributions
    expect(contribution?.package).toBe(REMOTE_PACKAGE)
    expect(new Set(contribution?.descriptors.map((descriptor) => descriptor.namespace))).toEqual(
      new Set([
        "bots",
        "botFiles",
        "botChannels",
        "botInteractions",
        "botConnectors",
        "botConnectorActions",
        "botConnections",
        "botMcpServers",
        "botConnectorStreams",
        "botWeb",
        "botManagedSessions",
        "botWorkspaces",
        "botMains",
        "botHeartbeat",
        "botMainView",
        "botMainInput",
        "botSkills",
        "botSettings",
        "botNotes",
        "botEnvironment",
        "botEnvironmentHost",
        "botOnboarding",
        "botVaults",
        "botSenders",
        "botGroups",
        "botSpaces",
        "botFeedback",
        "workspaceConnectors",
      ]),
    )

    fake.stream.push(LISTED)
    await settle()
    expect(fake.section().bots.getSnapshot()).toEqual({ status: "ready", snapshot: LISTED })
    expect(fake.section().waiting.getSnapshot()).toEqual({ x: 2 })
    const feed = fake.shellFace().approvals.feed("x")
    const off = feed.subscribe(() => {})
    await settle()
    expect(fake.botConnectorActions.watch).toHaveBeenCalledWith("x")
    expect(feed.getSnapshot()).toEqual({ status: "ready", actions: [], reconnecting: false })
    off()
    fake.current.set({ key: "m1" })
    const tree = fake.shellFace().files.treeOf("m1")
    tree.load()
    await settle()
    expect(tree.getSnapshot().entries.map((entry) => entry.name)).toEqual(["notes.md"])
    expect(fake.botFiles.list).toHaveBeenCalledWith("m1", "", expect.any(AbortSignal))
    fake.dispose()
  })

  it("opens a bot's settings from the section and the shell, with its channels read through the same contribution", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    fake.stream.push(LISTED)
    await settle()
    const overlay = fake
      .named("shell.overlay")
      .find((registration) => registration.options.id === "bot-core.settings")
    expect(typeof overlay?.component).toBe("function")
    const face = injectedBy<SettingsScreenFace>(overlay)
    expect(face.sections.getSnapshot().map((section) => section.id)).toEqual([
      SETTINGS_SECTION.general,
      "bot-core.mains",
      "bot-core.heartbeat",
      SETTINGS_SECTION.models,
      SETTINGS_SECTION.tools,
      SETTINGS_SECTION.workspaces,
      SETTINGS_SECTION.channels,
      "bot-core.environment",
      SETTINGS_SECTION.connectors,
      "bot-core.logins",
      "bot-core.skills",
      "bot-core.setting-changes",
      "bot-core.spaces",
    ])
    expect(face.flow.target.getSnapshot()).toBeNull()

    fake.section().openSettings("x")
    expect(face.flow.target.getSnapshot()).toEqual({
      botId: "x",
      section: SETTINGS_SECTION.general,
      detail: null,
      nav: true,
    })
    face.flow.close()
    fake.current.set({ key: "m1" })
    fake.shellFace().openSettings("x")
    expect(face.flow.target.getSnapshot()?.botId).toBe("x")

    const sectionOf = (id: string) => face.sections.getSnapshot().find((item) => item.id === id)
    const badge = sectionOf(SETTINGS_SECTION.channels)?.badge?.("x")
    const off = badge?.subscribe(() => {})
    await settle()
    expect(fake.botChannels.watch).toHaveBeenCalledWith("x")
    expect(badge?.getSnapshot()).toBeNull()
    off?.()
    const connectorsBadge = sectionOf(SETTINGS_SECTION.connectors)?.badge?.("x")
    const offConnectors = connectorsBadge?.subscribe(() => {})
    await settle()
    expect(fake.botConnectors.watch).toHaveBeenCalledWith("x", undefined)
    expect(connectorsBadge?.getSnapshot()).toBeNull()
    offConnectors?.()

    fake.stream.push({ bots: [], pending: [], preparingSessionIds: [] })
    await settle()
    expect(face.flow.target.getSnapshot()).toBeNull()
    fake.dispose()
  })

  it("opens the dsh-bots settings from the Bots section, its page in DSH's settings, and over a bot's settings", async () => {
    const fake = fakeContext()
    apply(fake.ctx)
    fake.stream.push(LISTED)
    await settle()
    const overlay = fake
      .named("shell.overlay")
      .find((registration) => registration.options.id === "bot-core.global-settings")
    expect(typeof overlay?.component).toBe("function")
    const global = injectedBy<GlobalSettingsScreenFace>(overlay)
    expect(global.sections.getSnapshot().map((section) => section.id)).toEqual([
      "bot-core.web",
      "bot-core.vm-host",
      "bot-core.mains",
      "bot-core.connections",
      "bot-core.workspaces",
      "bot-core.vaults",
      "bot-core.groups",
      "bot-core.spaces",
    ])
    expect(global.flow.target.getSnapshot()).toBeNull()

    const [page] = fake.named("settings.section")
    if (page === undefined) throw new Error("no DSH settings page")
    expect(typeof page.component).toBe("function")
    expect(page.options).toMatchObject({ id: "dsh-bots", order: 70, locale: "bot-core" })
    expect((page.options.label as () => string)()).toBe("dshSettings.nav")
    const home = { section: "bot-core.web", detail: null, nav: true }
    injectedBy<DshSettingsPageFace>(page).openGlobalSettings()
    expect(global.flow.target.getSnapshot()).toEqual(home)
    expect(global.stack.getSnapshot()).toEqual(["global"])
    global.flow.close()

    fake.section().openGlobalSettings()
    expect(global.flow.target.getSnapshot()).toEqual(home)
    fake.section().openSettings("x", SETTINGS_SECTION.connectors)
    const bots = injectedBy<SettingsScreenFace>(
      fake
        .named("shell.overlay")
        .find((registration) => registration.options.id === "bot-core.settings"),
    )
    expect(global.flow.target.getSnapshot()).toBeNull()
    expect(bots.flow.target.getSnapshot()?.botId).toBe("x")

    bots.flow.edits.hold()
    fake.section().openGlobalSettings()
    expect(bots.flow.guard.getSnapshot().leaving).toBeNull()
    expect(global.flow.target.getSnapshot()).toEqual(home)
    expect(bots.stack.getSnapshot()).toEqual(["bot", "global"])
    global.flow.close()
    expect(bots.stack.getSnapshot()).toEqual(["bot"])
    expect(bots.flow.target.getSnapshot()?.section).toBe(SETTINGS_SECTION.connectors)
    expect(bots.flow.guard.getSnapshot().pending).toBe(true)

    fake.section().openGlobalSettings()
    fake.section().openSettings("x", SETTINGS_SECTION.general)
    expect(global.flow.target.getSnapshot()).toBeNull()
    expect(bots.flow.guard.getSnapshot().leaving).toBe("move")
    bots.flow.discard()
    expect(bots.flow.target.getSnapshot()?.section).toBe(SETTINGS_SECTION.general)
    fake.dispose()
  })

  it("reports a failed mount: logged with its cause, and final for the bots and the files", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const cause = new Error('typert: Remote package "@loutres/dsh-bot-core" is already registered')
    const fake = fakeContext({ mountFailure: cause })
    apply(fake.ctx)
    await settle()
    expect(error).toHaveBeenCalledWith("bot-core: mounting the Remote failed", cause)
    expect(fake.section().bots.getSnapshot()).toEqual({ status: "failed", error: cause.message })

    fake.current.set({ key: "m1" })
    const tree = fake.shellFace().files.treeOf("m1")
    tree.load()
    await settle()
    expect(tree.getSnapshot().directories[""]).toEqual({
      status: "failed",
      failure: { kind: "mount", message: cause.message },
    })
    expect(fake.botFiles.list).not.toHaveBeenCalled()
    fake.dispose()
  })
})
