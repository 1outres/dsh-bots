import { createContext, createElement, type ReactNode, useContext } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { SessionListState, SessionSummary } from "../src/client/dsh/context"
import type { PendingInteraction } from "../src/client/dsh/session"
import { ManagedWaitCard } from "../src/client/managed-waits/card"
import { ManagedWaitDock } from "../src/client/managed-waits/dock"
import {
  createManagedWaitFace,
  MANAGED_WAIT_CARD_SLOT,
  type ManagedWaitFace,
} from "../src/client/managed-waits/face"
import type { ManagedWaitHold } from "../src/client/managed-waits/session"
import type { BotsState } from "../src/client/session-classification"
import { ShellRoot } from "../src/client/shell/ShellRoot"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../src/shared/managed-sessions"
import { bot, t, value } from "./support/client"
import { shellSlotProps } from "./support/shell"

const portals = vi.hoisted(() => ({
  calls: [] as { node: unknown; container: unknown }[],
}))

vi.mock("react-dom", () => ({
  createPortal: (node: ReactNode, container: Element) => {
    portals.calls.push({ node, container })
    return node
  },
}))

const FactoryAncestryContext = createContext<ReadonlySet<string>>(new Set())

function FactoryScope(props: { readonly name: string; readonly children: ReactNode }) {
  const ancestors = useContext(FactoryAncestryContext)
  if (ancestors.has(props.name)) {
    throw new Error(`recursive render of factory '${props.name}'`)
  }
  const next = new Set(ancestors)
  next.add(props.name)
  return createElement(FactoryAncestryContext.Provider, { value: next }, props.children)
}

const summary = (id: string): SessionSummary => ({
  id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
})

const sessions: SessionListState = {
  phase: "ready",
  ids: ["m1", "s1"],
  byId: { m1: summary("m1"), s1: summary("s1") },
}

const managed: BotManagedSessionsSnapshot = {
  sessions: [
    {
      botId: "x",
      sessionId: "s1",
      target: { kind: "workspace", workspaceId: "w1" },
      answerer: "owner",
      origin: "main",
      since: 1,
    } satisfies BotManagedSession,
  ],
}

const pending = new Map<string, PendingInteraction>([
  ["s1", { sessionId: "s1", key: "k1", kind: "test.wait" }],
])

function fakeHold() {
  const live = new Map<string, number>()
  let retains = 0
  let releases = 0
  const holdSession = (sessionId: string): ManagedWaitHold => {
    retains += 1
    live.set(sessionId, (live.get(sessionId) ?? 0) + 1)
    let released = false
    const release = () => {
      if (released) return
      released = true
      releases += 1
      const count = (live.get(sessionId) ?? 1) - 1
      if (count === 0) live.delete(sessionId)
      else live.set(sessionId, count)
    }
    return {
      reference: { sessionId, release },
      release,
    }
  }
  return { holdSession, live, retains: () => retains, releases: () => releases }
}

describe("the Main shell and the managed waits dock", () => {
  it("uses a factory guard that rejects the same factory rendered inside itself", () => {
    expect(() =>
      renderToStaticMarkup(
        createElement(FactoryScope, {
          name: "conversation.content",
          children: createElement(FactoryScope, {
            name: "conversation.content",
            children: "card",
          }),
        }),
      ),
    ).toThrow("recursive render of factory 'conversation.content'")
  })

  it("draws the embedded card outside the Main conversation factory through the seat", () => {
    const target = bot("x", "m1")
    const bots: BotsState = {
      status: "ready",
      snapshot: { bots: [target], pending: [], preparingSessionIds: [] },
    }
    const hold = fakeHold()
    const face: ManagedWaitFace = createManagedWaitFace({
      bots: value(bots),
      binding: value({ kind: "session", sessionId: "m1" }),
      managed: value(managed),
      pending: value(pending),
      sessions: value(sessions),
      holdSession: hold.holdSession,
      openSession: () => {},
      openWorkspace: async () => {},
    })
    const seat = {} as HTMLElement
    face.seats.offer("s1", seat)
    const cardModel = face.cards.of("x")
    const offCard = cardModel.subscribe(() => {})
    expect(hold.live.get("s1")).toBe(1)

    const renderFactorySlot = (name: string, input: object): ReactNode => {
      if (name !== "conversation.content") return null
      const content = input as { readonly variant: "main" | "embedded" }
      if (content.variant === "embedded") {
        return createElement(FactoryScope, {
          name,
          children: createElement("span", { "data-dshb-test-wait-card": "" }, "wait card"),
        })
      }
      return createElement(FactoryScope, {
        name,
        children: createElement(ManagedWaitDock, { ...face, sessionId: "m1", t }),
      })
    }
    const renderSlot = (key: string, _owner: object): ReactNode =>
      key === MANAGED_WAIT_CARD_SLOT
        ? createElement(ManagedWaitCard, { openWorkspace: face.openWorkspace, renderFactorySlot })
        : null
    const props = shellSlotProps({
      managedWaits: face,
      renderFactorySlot,
      renderSlot,
      SessionProvider: ({ children }) => children,
    })
    portals.calls.splice(0)
    const html = renderToStaticMarkup(createElement(ShellRoot, props))
    expect(portals.calls).toHaveLength(1)
    expect(portals.calls[0]?.container).toBe(seat)
    expect(html).toContain("data-dshb-managed-waits")
    expect(html).toContain('data-dshb-managed-wait="s1"')
    expect(html).toContain('data-dshb-test-wait-card=""')
    expect(html).toContain("wait card")

    offCard()
    expect(hold.live.size).toBe(0)
    expect(hold.releases()).toBe(hold.retains())
  })
})
