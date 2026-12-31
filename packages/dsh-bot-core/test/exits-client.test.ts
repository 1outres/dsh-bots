import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { changeRoute, recheckRoute, switchText } from "../src/client/exits/actions"
import type { ExitsClient } from "../src/client/exits/client"
import { ExitsSection } from "../src/client/exits/ExitsSection"
import {
  exitsBadge,
  exitUsers,
  routeChoices,
  routeOfChoice,
  sharersOf,
} from "../src/client/exits/model"
import { RecheckRow, RouteGroup } from "../src/client/exits/RouteGroup"
import { en } from "../src/client/i18n"
import { constant } from "../src/client/observable"
import type { BotExitsView, ExitStateView } from "../src/shared/exits"
import { translateWith } from "./support/client"

const t = translateWith(en)

const exit = (id: string, label: string, state: ExitStateView) => ({
  id,
  label,
  publicKey: "KEY",
  relay: "192.0.2.1:51820",
  state,
  setupCommand: `exit-host.sh relay-acl ${id}`,
  abandoned: [] as readonly string[],
})
const DIRECT = { kind: "direct" } as const
const TOKYO = { kind: "exit", exitId: "tokyo" } as const
const VIEW: BotExitsView = {
  support: {
    kind: "ready",
    networks: { total: 16, free: 14 },
    unconfirmed: [],
    imageMissing: false,
  },
  exits: [
    exit("tokyo", "Tokyo", { kind: "up", address: "198.51.100.7", at: 5 }),
    exit("osaka", "Osaka", { kind: "quarantined", reason: "its rules changed" }),
  ],
  routes: [
    { botId: "a1", name: "Ada", route: TOKYO, hold: null },
    { botId: "b2", name: "Bea", route: DIRECT, hold: null },
    { botId: "c3", name: "Cyd", route: null, hold: null },
  ],
}
const unused = async () => {
  throw new Error("the test does not change anything")
}
const clientOf = (view: BotExitsView): ExitsClient => ({
  ...constant({ status: "ready" as const, value: view }),
  addExit: unused,
  replaceExitKey: unused,
  removeExit: unused,
  clearExit: unused,
  forgetAbandonedGateways: unused,
  checkExits: unused,
  setRoute: unused,
})
const frame = {
  t,
  page: { detail: null, open: () => {}, replace: () => {}, back: () => {} },
  close: () => {},
  confirm: async () => false,
}
const section = (view: BotExitsView) =>
  renderToStaticMarkup(createElement(ExitsSection, { ...frame, exits: clientOf(view) }))
const group = (view: BotExitsView, botId: string, name: string) =>
  renderToStaticMarkup(
    createElement(RouteGroup, {
      t,
      confirm: frame.confirm,
      bot: { id: botId, name },
      exits: clientOf(view),
    }),
  )

describe("the routes a bot can have", () => {
  it("are the direct route and the exits, without one in quarantine", () => {
    expect(routeChoices(t, VIEW, "b2")).toEqual([
      { value: "direct", label: expect.any(String) },
      { value: "exit:tokyo", label: "Tokyo", disabled: false },
      { value: "exit:osaka", label: expect.stringContaining("Osaka"), disabled: true },
    ])
    expect(routeOfChoice("exit:tokyo")).toEqual(TOKYO)
    expect(routeOfChoice("direct")).toEqual(DIRECT)
  })

  it("offer nothing chosen to a bot without a record", () => {
    expect(routeChoices(t, VIEW, "c3")[0]).toMatchObject({ value: "none", disabled: true })
  })

  it("offer no exit on a VM host that cannot have one", () => {
    const choices = routeChoices(t, { ...VIEW, support: { kind: "unsupported" } }, "b2")
    expect(choices.slice(1).every((choice) => choice.disabled === true)).toBe(true)
  })

  it("name the bots that share an exit's address", () => {
    expect(sharersOf(VIEW, "tokyo", "b2")).toEqual(["Ada"])
    expect(sharersOf(VIEW, "tokyo", "a1")).toEqual([])
    expect(exitUsers(VIEW, "tokyo")).toEqual(["Ada"])
  })
})

describe("the exits section", () => {
  it("shows each exit's address, its bots and what to do about it", () => {
    const html = section(VIEW)
    expect(html).toContain("198.51.100.7")
    expect(html).toContain("Ada")
    expect(html).toContain("its rules changed")
    expect(html).toContain("exit-host.sh relay-acl tokyo")
    expect(html).toContain("14")
  })

  it("says that Proxmox VE has no exits, and offers no form", () => {
    const html = section({ ...VIEW, exits: [], support: { kind: "unsupported" } })
    expect(html).toContain("Proxmox")
    expect(html).not.toContain("data-dshb-exit-config")
  })

  it("says what the administrator still has to do", () => {
    const html = section({
      ...VIEW,
      support: {
        kind: "ready",
        networks: { total: 2, free: 0 },
        unconfirmed: ["dshx-2"],
        imageMissing: true,
      },
    })
    expect(html).toContain("dshx-2")
    expect(html).toContain("bot-exit.md")
  })

  it("tells the owner to stop a gateway left on another VM host", () => {
    const [tokyo] = VIEW.exits
    if (tokyo === undefined) throw new Error("no exit")
    const html = section({ ...VIEW, exits: [{ ...tokyo, abandoned: ["https://old:8443"] }] })
    expect(html).toContain("https://old:8443")
    expect(html).toContain("dsh-exit-tokyo")
    expect(html).toContain("data-dshb-exit-abandoned")
  })

  it("warns outside the section only about an exit in quarantine", () => {
    const badgeOf = (view: BotExitsView) => exitsBadge({ status: "ready", value: view })
    expect(badgeOf(VIEW)).toMatchObject({ tone: "danger" })
    expect(badgeOf({ ...VIEW, exits: VIEW.exits.slice(0, 1) })).toBeNull()
  })
})

describe("a bot's route group", () => {
  it("says what stays on the usual line and what cannot be used behind an exit", () => {
    const html = group(VIEW, "a1", "Ada")
    for (const word of ["Discord", "Matrix", "phone", "Tokyo", "198.51.100.7"]) {
      expect(html).toContain(word)
    }
    expect(group(VIEW, "b2", "Bea")).not.toContain("data-dshb-route-limits")
  })

  it("says all that before the owner switches, with the bots of the same address", () => {
    const text = switchText(t, VIEW, "b2", "exit:tokyo")
    for (const word of ["stops now", "Web search", "Discord", "phone", "Ada"]) {
      expect(text).toContain(word)
    }
    expect(switchText(t, VIEW, "a1", "direct")).not.toContain("Discord")
  })

  it("shows a hold and a missing record as a problem", () => {
    const held = VIEW.routes.map((route) =>
      route.botId === "a1" ? { ...route, hold: { reason: "another address", at: 1 } } : route,
    )
    expect(group({ ...VIEW, routes: held }, "a1", "Ada")).toContain("another address")
    expect(group(VIEW, "c3", "Cyd")).toContain("data-dshb-route-missing")
  })

  it("lets the owner check the same route again, without the usual line in between", async () => {
    const held = VIEW.routes.map((route) =>
      route.botId === "a1" ? { ...route, hold: { reason: "another address", at: 1 } } : route,
    )
    const view = { ...VIEW, routes: held }
    expect(group(view, "a1", "Ada")).toContain("data-dshb-route-recheck")
    const chosen: unknown[] = []
    const asked: string[] = []
    const exits = {
      setRoute: async (botId: string, route: unknown) => {
        chosen.push([botId, route])
        return view
      },
    }
    const act = (accept: boolean) =>
      recheckRoute({
        t,
        view,
        exits,
        bot: { id: "a1", name: "Ada" },
        confirm: async ({ description }) => {
          asked.push(description)
          return accept
        },
      })
    await act(false)
    expect(chosen).toEqual([])
    await act(true)
    expect(chosen).toEqual([["a1", TOKYO]])
    expect(asked.join()).not.toContain("usual line.")
    const direct = { t, view, exits, bot: { id: "b2", name: "Bea" }, confirm: async () => true }
    await recheckRoute(direct)
    await changeRoute(direct, "exit:tokyo")
    expect(chosen.slice(1)).toEqual([
      ["b2", DIRECT],
      ["b2", TOKYO],
    ])
  })

  it("calls that from its button, but not for an exit in quarantine", () => {
    let clicks = 0
    const row = (disabled: boolean) =>
      RecheckRow({ t, disabled, onRecheck: () => (clicks += 1) }).props.trailing.props
    row(false).onClick()
    expect(clicks).toBe(1)
    expect(row(true).disabled).toBe(true)
  })

  it("names what still leaves by the usual line", () => {
    for (const html of [group(VIEW, "a1", "Ada"), section(VIEW)]) {
      for (const word of ["other bot", "allowedHostTools", "already run"]) {
        expect(html).toContain(word)
      }
    }
  })

  it("says that Proxmox VE has no exits", () => {
    expect(group({ ...VIEW, support: { kind: "unsupported" } }, "b2", "Bea")).toContain("Proxmox")
  })
})
