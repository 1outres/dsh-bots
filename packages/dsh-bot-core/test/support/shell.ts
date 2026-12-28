import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { BotFilesClient } from "../../src/client/files"
import { createSessionModels, type FilesFace } from "../../src/client/files/files-face"
import type { MainViewFace } from "../../src/client/main-view/face"
import type { TimelineState } from "../../src/client/main-view/state"
import { createUnreadStore } from "../../src/client/main-view/unread"
import { createManagedWaitFace } from "../../src/client/managed-waits/face"
import type { FeedState } from "../../src/client/remote-feed"
import { createElementSeats } from "../../src/client/seats"
import type {
  BotsState,
  RegistrationStatus,
  SessionClass,
} from "../../src/client/session-classification"
import type { ShellSlotProps } from "../../src/client/shell/face"
import { createNoticeDismissal } from "../../src/client/shell/notice-dismissal"
import { createShellPopovers } from "../../src/client/shell/popovers"
import { ShellRoot } from "../../src/client/shell/ShellRoot"
import { createSidePanels, type SidePanels } from "../../src/client/shell/side-panels"
import { builtinShellEntries, createShellMenu } from "../../src/client/shell-menu"
import type { SessionListState, SessionSummary } from "../../src/client/types"
import { createViewer, type Viewer } from "../../src/client/viewer"
import type { SettingsScreenId } from "../../src/client/wiring/screens"
import type { BotEnvironmentView } from "../../src/shared/environment"
import type { BotManagedSessionsSnapshot } from "../../src/shared/managed-sessions"
import { bot, idleApprovals, idleConnectorPanels, idleInquiries, t, value } from "./client"
import { notesFace } from "./notes"

export function filesFace(viewer: Viewer = createViewer()): FilesFace {
  const models = createSessionModels({} as BotFilesClient, { set: () => 0, clear: () => {} })
  return {
    viewer,
    width: { ...value(420), resize: () => {} },
    linksAvailable: value(true),
    treeOf: models.treeOf,
    searchOf: models.searchOf,
    previewOf: models.previewOf,
  }
}

export function mainViewFace(): MainViewFace {
  return {
    timelines: {
      feed: () => ({ ...value<TimelineState>({ status: "loading" }), loadEarlier() {} }),
    },
    images: { load: () => new Promise(() => {}), dispose() {} },
    presentedImages: { load: () => new Promise(() => {}), dispose() {} },
    seats: createElementSeats(),
    width: { ...value(640), resize: () => {} },
    connectors: idleConnectorPanels.panels,
    connectorText: (value) => value.en,
    unread: createUnreadStore(),
    seenRequestIds: () => ({
      getSnapshot: () => new Set<string>(),
      subscribe: () => () => {},
    }),
    pending: {
      read: async () => ({ ok: true }),
      discard: async () => ({ ok: true }),
    },
    decide: async () => ({ kind: "unreachable", failure: "connection" }),
    sendText: async () => ({ sent: true, sessionId: "m1", mode: "steer" }),
  }
}

export const target = bot("x", "m1")

export const READY: BotsState = {
  status: "ready",
  snapshot: { bots: [target], pending: [], preparingSessionIds: [] },
}

export const known: SessionClass = { kind: "bot", botId: "x", bot: target, source: "bots" }

export const pending: SessionClass = {
  kind: "bot",
  botId: "x",
  bot: undefined,
  source: "preset",
}

export const summary = (id: string): SessionSummary => ({
  id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
  retainedBy: { mainView: 1 },
})

export const list = (ids: string[]): SessionListState => ({
  phase: "ready",
  ids,
  byId: Object.fromEntries(ids.map((id) => [id, summary(id)])),
})

export function menuOf(viewer: Viewer, panels: SidePanels = createSidePanels(viewer)) {
  const menu = createShellMenu()
  for (const item of builtinShellEntries({
    viewer,
    panels,
    approvals: idleApprovals,
    inquiries: idleInquiries,
    connectorPanels: idleConnectorPanels.panels,
  })) {
    menu.register(item)
  }
  return menu
}

export function shellSlotProps(overrides: Partial<ShellSlotProps> = {}): ShellSlotProps {
  const renderFactorySlot = () => "[content]"
  const viewer = createViewer()
  const panels = createSidePanels(viewer)
  const popovers = createShellPopovers({ panels, viewer })
  const managedWaits = createManagedWaitFace({
    bots: value(READY),
    binding: value({ kind: "session", sessionId: "m1" }),
    managed: value<BotManagedSessionsSnapshot>({ sessions: [] }),
    pending: value(new Map()),
    sessions: value(list(["m1"])),
    holdSession: () => ({
      reference: { sessionId: "", release() {} },
      release() {},
    }),
    openSession: () => {},
    openWorkspace: async () => {},
  })
  return {
    t,
    sessionId: "m1",
    useSession: (selector) => selector({ blank: false, running: false, openState: "open" }),
    useConversation: (selector) => selector({ activeTargets: new Set() }),
    useSessions: (selector) => selector(list(["m1"])),
    openWorkspace: async () => {},
    renderFactorySlot,
    classification: value(known),
    bots: value(READY),
    rightbarRegistration: value<RegistrationStatus>({ state: "active" }),
    progress: value<string | null>(null),
    pending: { retryCreate() {}, discardCreate() {}, retryRemove() {}, dismissRemove() {} },
    lockdownNotice: createNoticeDismissal(),
    reconnectNow: () => {},
    environmentOf: () => value<FeedState<BotEnvironmentView>>({ status: "loading" }),
    menu: menuOf(viewer, panels),
    openSettings: () => {},
    status: value({}),
    clearError: () => {},
    approvals: idleApprovals,
    inquiries: idleInquiries,
    actionsWidth: { ...value(420), resize: () => {} },
    panels,
    popovers,
    settingsStack: value<readonly SettingsScreenId[]>([]),
    popoverHost: value<HTMLElement | null>(null),
    connectorPanels: idleConnectorPanels,
    incidents: value<Readonly<Record<string, number>>>({}),
    renderSlot: () => null,
    files: filesFace(viewer),
    notes: notesFace(),
    mainView: mainViewFace(),
    managedWaits,
    SessionProvider: ({ children }) => children,
    ...overrides,
  }
}

export const renderShell = (shellProps: ShellSlotProps) =>
  renderToStaticMarkup(createElement(ShellRoot, shellProps))
