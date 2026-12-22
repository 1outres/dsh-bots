import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { AccountsGroup } from "../src/client/accounts/AccountsGroup"
import { botAssignment } from "../src/client/accounts/assignment"
import { beginRequestOf, liveAttemptOf } from "../src/client/accounts/managed-sign-in"
import {
  createSignInSeats,
  type RenderSignInSlot,
  SignInSeatsProvider,
  seatBody,
} from "../src/client/accounts/sign-in-slot"
import { SIGN_IN_UI } from "../src/client/accounts/sign-in-ui"
import { assignedToBot, providerReady, providerStanding } from "../src/client/connections-view"
import { ConnectionsSettings } from "../src/client/global-settings/ConnectionsSettings"
import { CONNECTIONS_EN, CONNECTIONS_JA } from "../src/client/i18n-connections"
import { SETTINGS_CSS } from "../src/client/styles-settings"
import type {
  BotConnectionsSnapshot,
  ConnectionAttemptView,
  ConnectionProviderReadiness,
  ConnectionProviderView,
  ConnectionView,
} from "../src/shared/connections"
import { botSubject, workspaceSubject } from "../src/shared/connectors"
import { t, translateWith } from "./support/client"
import { idleConnections } from "./support/connectors-client"

const proton = (readiness: ConnectionProviderReadiness): ConnectionProviderView => ({
  id: "proton",
  name: "Proton Mail",
  services: [{ connectorId: "pmail", name: "Proton Mail", scopes: [] }],
  method: { kind: "managed", readiness },
  development: false,
})

const ann: ConnectionView = {
  id: "conn-1",
  provider: "proton",
  method: "managed",
  services: ["pmail"],
  label: "ann@proton.test",
  account: { subject: "user-ann", email: "ann@proton.test" },
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: ["b1"],
}

const live: ConnectionAttemptView = {
  id: "att-1",
  provider: "proton",
  services: ["pmail"],
  startedAt: 1,
  expiresAt: 2,
  state: { kind: "step", stepId: "signin" },
}

function feed(snapshot: BotConnectionsSnapshot) {
  return { ...idleConnections(), getSnapshot: () => ({ status: "ready" as const, snapshot }) }
}

function settings(snapshot: BotConnectionsSnapshot, translate = t) {
  return renderToStaticMarkup(
    createElement(SignInSeatsProvider, {
      seats: createSignInSeats(),
      children: createElement(ConnectionsSettings, {
        t: translate,
        page: { detail: null, open() {}, replace() {}, back() {} },
        close: () => {},
        confirm: async () => false,
        text: (value) => value.en,
        connections: feed(snapshot),
      }),
    }),
  )
}

function group(provider: ConnectionProviderView, snapshot: BotConnectionsSnapshot) {
  return renderToStaticMarkup(
    createElement(SignInSeatsProvider, {
      seats: createSignInSeats(),
      children: createElement(AccountsGroup, {
        title: "Accounts",
        t,
        provider,
        snapshot,
        connections: feed(snapshot),
        confirm: async () => false,
        assignment: botAssignment("b1", feed(snapshot)),
        text: (value) => value.en,
      }),
    }),
  )
}

describe("the sign-in slot", () => {
  it("is drawn by one host for every seat a settings screen takes, keyed by the provider", () => {
    const seats = createSignInSeats()
    const owner = {
      provider: proton({ state: "ready" }),
      attempt: undefined,
      begin: async () => {},
      submit: async () => {},
      cancel: async () => {},
      ui: SIGN_IN_UI,
    }
    const element = {} as HTMLElement
    const taken = seats.take({ element, owner, fallback: "missing" })
    const [seat] = seats.getSnapshot()
    if (seat === undefined) throw new Error("no seat")
    const renderSlot = vi.fn<RenderSignInSlot>(
      (_key, _owner, options) => options.fallback as ReactNode,
    )
    expect(seatBody(seat, renderSlot)).toBe("missing")
    expect(renderSlot).toHaveBeenCalledWith("bot-core.connection.sign-in", owner, {
      entryKey: "proton",
      fallback: "missing",
    })
    taken.update({ element, owner: { ...owner, attempt: undefined }, fallback: "other" })
    expect(seats.getSnapshot()[0]?.fallback).toBe("other")
    taken.leave()
    expect(seats.getSnapshot()).toEqual([])
  })
})

describe("the provider sections of the accounts settings", () => {
  it("are spaced like separate groups, also when a section starts with its first group", () => {
    const google = {
      ...proton({ state: "ready" }),
      id: "google",
      name: "Google",
    }
    const html = settings({
      providers: [google, proton({ state: "ready" })],
      connections: [ann],
      attempts: [],
      removals: [],
    })
    expect(html.match(/class="dshb-settings-groups dshb-connections-provider"/g)).toHaveLength(2)
    expect(SETTINGS_CSS).toContain(
      ".dshb-connections-provider + .dshb-connections-provider { margin-top: 24px; }",
    )
  })
})

describe("managed providers in the accounts settings", () => {
  it("show the provider's readiness instead of an OAuth client, and its sign-in screen through the slot", () => {
    const snapshot = {
      providers: [proton({ state: "ready" })],
      connections: [ann],
      attempts: [live],
      removals: [],
    }
    const html = settings(snapshot)
    expect(html).toContain('data-dshb-managed="proton"')
    expect(html).not.toContain("data-dshb-oauth")
    expect(html).toContain('data-dshb-provider-readiness="ready"')
    expect(html).toContain('data-dshb-account="ann@proton.test"')
    expect(html).toContain('data-dshb-connections-attempt="step"')
    expect(html).toContain('data-dshb-connections-sign-in="proton"')
    expect(html).toContain("data-dshb-sign-in-seat")
  })

  it("show why the provider is not ready, and offer no new account until it is", () => {
    const preparing = proton({ state: "preparing", step: "downloading Bridge" })
    const html = settings({ providers: [preparing], connections: [], attempts: [], removals: [] })
    expect(html).toContain('data-dshb-provider-readiness="preparing"')
    expect(html).toContain("downloading Bridge")
    const snapshot = { providers: [preparing], connections: [ann], attempts: [], removals: [] }
    expect(group(preparing, snapshot)).not.toContain("data-dshb-connections-add")
    expect(group(proton({ state: "ready" }), snapshot)).toContain("data-dshb-connections-add")
  })

  it("shows a provider failure from its code in the language of the screen", () => {
    const failed = proton({
      state: "failed",
      code: "missing-pass",
      reason: "pass is not installed on the Host (install pass)",
    })
    const snapshot = { providers: [failed], connections: [], attempts: [], removals: [] }
    const english = settings(snapshot, translateWith(CONNECTIONS_EN))
    expect(english).toContain(CONNECTIONS_EN["connections.readiness.failure.missing-pass"])
    expect(english).not.toContain("pass is not installed on the Host")
    const japanese = settings(snapshot, translateWith(CONNECTIONS_JA))
    expect(japanese).toContain(CONNECTIONS_JA["connections.readiness.failure.missing-pass"])
    expect(japanese).not.toContain("pass is not installed on the Host")
  })

  it("count as set up only when ready", () => {
    const snapshot = { providers: [], connections: [ann], attempts: [], removals: [] }
    expect(providerStanding(snapshot, proton({ state: "preparing" }), assignedToBot("b1"))).toEqual(
      {
        kind: "preparing",
      },
    )
    expect(
      providerStanding(
        snapshot,
        proton({ state: "failed", code: "missing-pass", reason: "no pass" }),
        assignedToBot("b1"),
      ),
    ).toEqual({ kind: "failed", code: "missing-pass" })
    expect(providerStanding(snapshot, proton({ state: "ready" }), assignedToBot("b1"))).toEqual({
      kind: "connected",
      count: 1,
    })
    expect(providerReady(proton({ state: "ready" }))).toBe(true)
    expect(
      providerReady(proton({ state: "failed", code: "missing-pass", reason: "no pass" })),
    ).toBe(false)
  })

  it("draws the missing note with Cancel in the seat until a host claims it", () => {
    const snapshot = {
      providers: [proton({ state: "ready" })],
      connections: [],
      attempts: [live],
      removals: [],
    }
    const seats = createSignInSeats()
    const draw = () =>
      renderToStaticMarkup(
        createElement(SignInSeatsProvider, {
          seats,
          children: createElement(AccountsGroup, {
            title: "Accounts",
            t,
            provider: snapshot.providers[0] as ConnectionProviderView,
            snapshot,
            connections: feed(snapshot),
            confirm: async () => false,
            text: (value) => value.en,
          }),
        }),
      )
    const alone = draw()
    expect(alone).toContain("connections.signIn.missing(Proton Mail)")
    expect(alone).toContain("data-dshb-connections-sign-in-cancel")
    const leave = seats.host()
    expect(draw()).not.toContain("connections.signIn.missing")
    leave()
    expect(draw()).toContain("connections.signIn.missing")
  })

  it("shows in the global settings a sign-in a bot's settings started, and pending removals", () => {
    const fromBot = { ...live, subject: botSubject("b1") }
    const html = settings({
      providers: [proton({ state: "ready" })],
      connections: [],
      attempts: [fromBot],
      removals: [
        {
          connectionId: "conn-9",
          provider: "proton",
          label: "old@proton.test",
          since: 1,
          problem: "Bridge did not remove the account",
        },
      ],
    })
    expect(html).toContain('data-dshb-connections-attempt="step"')
    expect(html).toContain('data-dshb-connections-sign-in="proton"')
    expect(html).toContain('data-dshb-connections-removal="conn-9"')
    expect(html).toContain("connections.removal.pending(Proton Mail)")
    expect(html).toContain("Bridge did not remove the account")
  })

  it("lets no sign-in request from a slot change the provider or the subject", () => {
    expect(
      beginRequestOf(
        { connectionId: "c1", provider: "other", subject: workspaceSubject("w9") } as never,
        "proton",
        botSubject("b1"),
      ),
    ).toEqual({ connectionId: "c1", provider: "proton", subject: botSubject("b1") })
    expect(
      beginRequestOf(
        { services: ["pmail"], subject: botSubject("x") } as never,
        "proton",
        undefined,
      ),
    ).toEqual({ services: ["pmail"], provider: "proton" })
  })

  it("finds a live attempt only for the subject that started it", () => {
    const snapshot = {
      providers: [],
      connections: [],
      attempts: [{ ...live, subject: botSubject("b1") }],
      removals: [],
    }
    expect(liveAttemptOf(snapshot, "proton", botSubject("b1"))?.id).toBe("att-1")
    expect(liveAttemptOf(snapshot, "proton", botSubject("b2"))).toBeUndefined()
    expect(liveAttemptOf(snapshot, "proton", workspaceSubject("w1"))).toBeUndefined()
    expect(liveAttemptOf(snapshot, "proton", undefined)?.id).toBe("att-1")
  })
})
