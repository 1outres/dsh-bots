import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { en, ja } from "../../src/connector-phone/client/i18n"
import { LeaveQuestion, PhoneTabs } from "../../src/connector-phone/client/PhoneTabs"
import { PoolPanelView } from "../../src/connector-phone/client/PoolPanelView"
import { PoolSession } from "../../src/connector-phone/client/pool-session"
import { firstTab, tabChange } from "../../src/connector-phone/client/tabs"
import type { PhoneView, PoolDown } from "../../src/connector-phone/shared/pool"
import { fakeDesk, sync } from "./support"

function wire() {
  const sent: unknown[] = []
  const items: PoolDown[] = []
  let wake: () => void = () => {}
  let over: "no" | "ended" | "failed" = "no"
  const stream = {
    send: (item: unknown) => sent.push(item),
    end() {},
    dispose() {
      over = "ended"
      wake()
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const item = items.shift()
        if (item !== undefined) yield item
        else if (over === "ended") return
        else if (over === "failed") throw new Error("the stream broke")
        else
          await new Promise<void>((resolve) => {
            wake = resolve
          })
      }
    },
  }
  const down = async (item: PoolDown | "failed") => {
    if (item === "failed") over = "failed"
    else items.push(item)
    wake()
    await new Promise((resolve) => setImmediate(resolve))
  }
  return { stream, sent, down }
}
const EMPTY = { type: "pool", botId: "b1", pool: { phones: [], waiting: [] } } as const

describe("the panel's session", () => {
  it("shows the pool and sends one command at a time", async () => {
    const io = wire()
    const session = new PoolSession(() => io.stream as never)
    expect(session.getSnapshot().status).toBe("connecting")
    await io.down(EMPTY)
    expect(session.getSnapshot()).toMatchObject({ status: "connected", botId: "b1", busy: false })
    session.act({ type: "ready", phoneId: "p1" })
    session.act({ type: "ready", phoneId: "p1" })
    expect(io.sent).toEqual([{ type: "ready", phoneId: "p1" }])
    expect(session.getSnapshot().busy).toBe(true)
    await io.down({ type: "failed", message: "not reset" })
    expect(session.getSnapshot()).toMatchObject({ busy: false, failure: "not reset" })
    session.act({ type: "assign", phoneId: "p1" })
    expect(session.getSnapshot().failure).toBeNull()
    await io.down({ type: "done" })
    expect(session.getSnapshot().busy).toBe(false)
    session.dispose()
  })

  it("says that it was cut off, and connects again on request", async () => {
    const wires = [wire(), wire()]
    let opened = 0
    const session = new PoolSession(() => wires[opened++]?.stream as never)
    await wires[0]?.down("failed")
    expect(session.getSnapshot()).toMatchObject({
      status: "disconnected",
      failure: "the stream broke",
    })
    session.connect()
    await wires[1]?.down(EMPTY)
    expect(session.getSnapshot()).toMatchObject({ status: "connected", failure: null })
    session.dispose()
  })
})

const t = (key: string, params: Record<string, unknown> = {}) => {
  const text = en[key]
  if (text === undefined) throw new Error(`no text ${key}`)
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
}

describe("the tabs of the panel", () => {
  it("start with the screen for a bot that has a phone, and with the pool otherwise", async () => {
    const phone = {
      ...(await (async () => {
        const desk = fakeDesk().start()
        await sync(desk)
        return desk.view().phones[0]
      })()),
    } as PhoneView
    const pool = (change: Partial<PhoneView>) => ({
      phones: [{ ...phone, ...change }],
      waiting: [],
    })
    expect(firstTab({ pool: null, botId: null })).toBeNull()
    expect(firstTab({ pool: pool({ stage: "leased", botId: "b1" }), botId: "b1" })).toBe("screen")
    expect(firstTab({ pool: pool({ stage: "leased", botId: "b2" }), botId: "b1" })).toBe("manage")
    expect(firstTab({ pool: pool({ stage: "kept", botId: "b1" }), botId: "b1" })).toBe("manage")
  })

  it("ask before they end the person's control", () => {
    expect(tabChange("screen", "manage", true)).toBe("ask")
    expect(tabChange("screen", "manage", false)).toBe("switch")
    expect(tabChange("screen", "screen", true)).toBe("stay")
    expect(tabChange("manage", "screen", false)).toBe("switch")
    const html = renderToStaticMarkup(
      createElement(LeaveQuestion, { t, onLeave: () => {}, onStay: () => {} }),
    )
    expect(html).toContain(en["leave.question"])
    expect(html.match(/<button/g)).toHaveLength(2)
  })

  it("name both parts and mark the open one", () => {
    const html = renderToStaticMarkup(
      createElement(PhoneTabs, { t, tab: "manage", onTab: () => {}, children: "the pool" }),
    )
    expect(html).toMatch(/aria-selected="false"[^>]*>Screen</)
    expect(html).toMatch(/aria-selected="true"[^>]*>Manage phones</)
    expect(html).toContain("the pool")
  })
})

describe("the panel", () => {
  const phone = async (change: Partial<PhoneView>) => {
    const desk = fakeDesk().start()
    await sync(desk)
    const view = desk.view().phones[0]
    if (view === undefined) throw new Error("no phone")
    return { ...view, ...change }
  }
  const render = (phones: readonly PhoneView[], botId = "b1") =>
    renderToStaticMarkup(
      createElement(PoolPanelView, {
        t,
        state: {
          status: "connected",
          botId,
          pool: {
            phones,
            waiting: [{ botId: "b2", bot: "Bob", reason: "a bank app", since: 1 }],
          },
          busy: false,
          failure: null,
        },
        onAct: () => {},
        onReconnect: () => {},
      }),
    )

  it("shows each phone with what the owner can do, and who waits", async () => {
    const html = render([
      await phone({ stage: "leased", botId: "b1", bot: "Ada", actions: ["route", "release"] }),
    ])
    for (const text of [
      "Nothing Phone (3a) Lite",
      "Ada",
      "VLAN 41",
      "bot-1",
      "Bob",
      "a bank app",
    ]) {
      expect(html).toContain(text)
    }
    expect(html).toContain('data-dsph-act="route"')
    expect(html).toContain('data-dsph-act="release"')
    expect(html).not.toContain('data-dsph-act="erase"')
  })

  it("has a text for every stage, link, connection and command, in both languages", async () => {
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort())
    for (const stage of [
      "setup",
      "reset",
      "free",
      "leased",
      "kept",
      "broken",
      "retired",
    ] as const) {
      for (const network of ["open", "closed", "unmanaged", "unknown"] as const) {
        for (const connection of [
          "ready",
          "absent",
          "unauthorized",
          "offline",
          "booting",
          null,
        ] as const) {
          expect(() => t(`stage.${stage}`)).not.toThrow()
          const view = await phone({ stage, network, connection, listed: network !== "open" })
          expect(render([view]).length).toBeGreaterThan(0)
        }
      }
    }
    for (const type of [
      "ready",
      "assign",
      "unreserve",
      "route",
      "release",
      "erase",
      "break",
      "retire",
      "restore",
      "detach",
    ]) {
      expect(en[`act.${type}`]).toBeTruthy()
    }
  })

  it("explains an empty pool", () => {
    expect(render([])).toContain("bot-connector-phone")
  })
})
