import type { ActionsHub } from "../../src/client/approvals/hub"
import type { ConnectorPanelsFace } from "../../src/client/connector-panels/face"
import type {
  ConnectorPanelPlace,
  ConnectorPanelPlaces,
} from "../../src/client/connector-panels/places"
import type { SessionStatus } from "../../src/client/dsh/session"
import type { InquiriesHub } from "../../src/client/inquiries/model"
import { FORMAT_LOCALE_KEY } from "../../src/client/locale-format"
import { constant } from "../../src/client/observable"
import type { Attention } from "../../src/client/reading/attention"
import type { ReadingFace } from "../../src/client/reading/face"
import type { ReadingState } from "../../src/client/reading/state"
import type { Observable, Translate } from "../../src/client/types"
import type { BotView, CreationPhase, PendingBotView } from "../../src/shared/bots"

export const bot = (id: string, mainSessionId: string, sessionIds: string[] = []): BotView => ({
  id,
  name: `Bot ${id}`,
  avatar: { kind: "character", character: "capsule", color: "#6366F1" },
  mainSessionId,
  mainStartedAt: 0,
  timezone: "UTC",
  busyDelivery: "steer",
  sessionIds,
  formerMainIds: [],
  toolExecution: "native",
  createdAt: 0,
})

export const creating = (
  id: string,
  sessionIds: string[] = [],
  phase: CreationPhase = "queued",
): PendingBotView => ({
  id,
  name: `Bot ${id}`,
  avatar: { kind: "character", character: "capsule", color: "#6366F1" },
  operation: { kind: "create", phase },
  startedAt: 0,
  sessionIds,
  createdAt: 0,
})

export function value<T>(initial: T): Observable<T> & { set(next: T): void } {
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

export const idleReadingFace = (overrides: Partial<ReadingFace> = {}): ReadingFace => ({
  state: value<ReadingState>({ status: "ready", snapshot: { bots: {} } }),
  unread: value<Readonly<Record<string, number>>>({}),
  sessionStatus: value<ReadonlyMap<string, SessionStatus>>(new Map()),
  attention: value<Attention>({ visible: true, focused: true }),
  markRead: async () => {},
  markUnread: async () => {},
  acknowledge: async () => {},
  following() {},
  ...overrides,
})

export const t: Translate = (key, params) => {
  if (key === FORMAT_LOCALE_KEY) return "en"
  return params === undefined ? key : `${key}(${Object.values(params).join(",")})`
}

export const translateWith =
  (dictionary: Readonly<Record<string, string>>): Translate =>
  (key, params) =>
    (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) =>
      params !== undefined && name in params ? String(params[name]) : match,
    )

const idlePlace: ConnectorPanelPlace = {
  shows: () => constant(false),
  open: () => {},
  toggle: () => {},
}

export const idlePlaces: ConnectorPanelPlaces = { side: idlePlace, popover: idlePlace }

export const idleConnectorPanels: ConnectorPanelsFace = {
  panels: {
    feed: () => ({
      getSnapshot: () => ({ status: "loading" }),
      subscribe: () => () => {},
    }),
  },
  places: idlePlaces,
  width: { getSnapshot: () => 720, subscribe: () => () => {}, resize: () => {} },
  text: (value) => value.en,
  openStream: () => {
    throw new Error("idle")
  },
}

export const idleInquiries: InquiriesHub = {
  feed: () => ({
    getSnapshot: () => ({ status: "loading" }),
    subscribe: () => () => {},
    answer: async () => ({ kind: "unreachable", message: "idle" }),
  }),
}

export const idleApprovals: ActionsHub = {
  feed: () => ({
    getSnapshot: () => ({ status: "loading" }),
    subscribe: () => () => {},
    decide: async () => ({ kind: "unreachable", failure: "connection" }),
  }),
}
