import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { SessionListState, SessionSummary } from "../src/client/dsh/context"
import type { PendingInteraction } from "../src/client/dsh/session"
import { en } from "../src/client/i18n"
import type { MainBinding } from "../src/client/main-session"
import { ManagedWaitCard } from "../src/client/managed-waits/card"
import { ManagedWaitDock, type ManagedWaitDockProps } from "../src/client/managed-waits/dock"
import { createManagedWaitFace } from "../src/client/managed-waits/face"
import type { ManagedWaitHold } from "../src/client/managed-waits/session"
import { MANAGED_WAITS_CSS } from "../src/client/managed-waits/styles"
import type { BotsState } from "../src/client/session-classification"
import type { Translate } from "../src/client/types"
import type { BotManagedSession, BotManagedSessionsSnapshot } from "../src/shared/managed-sessions"
import { bot, translateWith, value } from "./support/client"

const t: Translate = translateWith(en)

const target = bot("x", "m1")
const ready: BotsState = {
  status: "ready",
  snapshot: { bots: [target], pending: [], preparingSessionIds: [] },
}

const summary = (id: string): SessionSummary => ({
  id,
  displayTitle: id,
  running: false,
  blank: false,
  updatedAt: 0,
})

const list = (ids: readonly string[]): SessionListState => ({
  phase: "ready",
  ids,
  byId: Object.fromEntries(ids.map((id) => [id, summary(id)])),
})

const managedSession = (sessionId: string): BotManagedSession => ({
  botId: "x",
  sessionId,
  target: { kind: "workspace", workspaceId: "w1" },
  answerer: "owner",
  origin: "main",
  since: 1,
})

const waiting = (...sessionIds: readonly string[]) =>
  new Map<string, PendingInteraction>(
    sessionIds.map((sessionId) => [
      sessionId,
      { sessionId, key: `k-${sessionId}`, kind: "test.wait" },
    ]),
  )

const hold: ManagedWaitHold = {
  reference: { sessionId: "", release() {} },
  release() {},
}

function scene(props: {
  sessionId?: string
  binding?: MainBinding
  sessions?: readonly string[]
  waiting?: readonly string[]
}) {
  const ids = props.sessions ?? ["m1"]
  const pendingIds = props.waiting ?? ids.filter((id) => id !== "m1")
  const managed: BotManagedSessionsSnapshot = {
    sessions: ids.filter((id) => id !== "m1").map(managedSession),
  }
  const face = createManagedWaitFace({
    bots: value(ready),
    binding: value(props.binding ?? { kind: "session", sessionId: "m1" }),
    managed: value(managed),
    pending: value(waiting(...pendingIds)),
    sessions: value(list(ids)),
    holdSession: () => hold,
    openSession: vi.fn(),
    openWorkspace: async () => {},
  })
  const dock: ManagedWaitDockProps = {
    ...face,
    sessionId: props.sessionId ?? "m1",
    t,
  }
  return { dock, face }
}

describe("ManagedWaitDock", () => {
  it("returns nothing for a session that is not the shown Main", () => {
    for (const sessionId of ["s1", "child"]) {
      const { dock } = scene({ sessionId, sessions: ["m1", "s1"] })
      expect(renderToStaticMarkup(createElement(ManagedWaitDock, dock))).toBe("")
    }
  })

  it("draws no frame while nothing waits and keeps the live region", () => {
    const { dock } = scene({ sessions: ["m1"], waiting: [] })
    const html = renderToStaticMarkup(createElement(ManagedWaitDock, dock))
    expect(html).not.toContain("<section")
    expect(html).not.toContain("dshb-mw-frame")
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain("dshb-visually-hidden")
  })

  it("draws one row per wait, the expanded seat and the open button", () => {
    const { dock } = scene({ sessions: ["m1", "s1", "s2"], waiting: ["s1", "s2"] })
    const html = renderToStaticMarkup(createElement(ManagedWaitDock, dock))
    expect(html).toContain("<section")
    expect(html).toContain('aria-label="Sessions waiting for you"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('data-dshb-managed-waits=""')
    expect(html).toContain('class="dshb-mw-live dshb-visually-hidden"')
    expect(html.match(/data-dshb-managed-wait-row=/g)).toHaveLength(2)
    expect(html).toContain(">s1</span>")
    expect(html).toContain(">is waiting for you</span>")
    expect(html).toContain(">Open session</button>")
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-dshb-managed-wait="s1"')
    expect(html).not.toContain("autofocus")
    expect(html.match(/class="dshb-mw-chevron" aria-hidden="true"/g)).toHaveLength(2)
  })
})

describe("ManagedWaitDock with several waits", () => {
  it("draws the open card right under its own row", () => {
    const { dock, face } = scene({
      sessions: ["m1", "s1", "s2", "s3"],
      waiting: ["s1", "s2", "s3"],
    })
    face.models.of("x").click("s2")
    const html = renderToStaticMarkup(createElement(ManagedWaitDock, dock))
    const row = (id: string) => html.indexOf(`data-dshb-managed-wait-row="${id}"`)
    const card = html.indexOf('data-dshb-managed-wait="s2"')
    expect(row("s1")).toBeGreaterThan(-1)
    expect(card).toBeGreaterThan(row("s2"))
    expect(card).toBeLessThan(row("s3"))
  })
})

describe("MANAGED_WAITS_CSS", () => {
  it("lets the card's own body scroll so that its buttons stay inside the block", () => {
    expect(MANAGED_WAITS_CSS).toContain("--dshb-mw-card-height: min(50vh, 420px);")
    expect(MANAGED_WAITS_CSS).toContain("max-height: var(--dshb-mw-card-height);")
    expect(MANAGED_WAITS_CSS).toContain(
      "--dsh-composer-text-max-height: calc(var(--dshb-mw-card-height) - 130px);",
    )
  })

  it("gives the embedded card the full width of the block", () => {
    expect(MANAGED_WAITS_CSS).toContain("--dsh-composer-side-clearance: -8px;")
    expect(MANAGED_WAITS_CSS).toContain("--dsh-chat-content-width: 100%;")
    expect(MANAGED_WAITS_CSS).toContain("--dsh-composer-card-max-width: 100%;")
  })
})

describe("ManagedWaitCard", () => {
  it("draws the embedded conversation with no views", () => {
    const calls: { name: string; props: object; slots: Record<string, () => null> }[] = []
    const html = renderToStaticMarkup(
      createElement(ManagedWaitCard, {
        openWorkspace: async () => {},
        renderFactorySlot: (
          name: string,
          props: object,
          options: { slots: Record<string, () => null> },
        ) => {
          calls.push({ name, props, slots: options.slots })
          return createElement("span", null, "wait card")
        },
      }),
    )
    expect(html).toBe("<span>wait card</span>")
    expect(calls).toHaveLength(1)
    expect(calls[0]?.name).toBe("conversation.content")
    expect(calls[0]?.props).toMatchObject({
      variant: "embedded",
      phase: "active",
      hero: false,
    })
    expect(calls[0]?.slots.views?.()).toBe(null)
  })
})
