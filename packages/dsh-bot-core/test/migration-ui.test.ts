import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { BotNoticeToast } from "../src/client/BotNoticeToast"
import {
  createGlobalSettingsSections,
  type GlobalSettingsSection,
} from "../src/client/global-settings/sections"
import { en } from "../src/client/i18n"
import { MigrationSection } from "../src/client/migration/MigrationSection"
import { wireMigrationNotice } from "../src/client/migration/notice"
import { migrationNoticeOf, migrationReportOf } from "../src/client/migration/report"
import { createNoticeStore } from "../src/client/notices"
import { createStore } from "../src/client/observable"
import { followMigrationSection, migrationBadge } from "../src/client/wiring/migration"
import {
  type BotMigrationView,
  emptyMigrationCounts,
  type MigrationStepView,
} from "../src/shared/migration"
import { translateWith } from "./support/client"

const origin = "https://dsh.test"
const redirectUri = `${origin}/connector-hub/oauth/callback`

function viewWith(
  steps: readonly MigrationStepView[],
  over: Partial<BotMigrationView> = {},
): BotMigrationView {
  const counts = emptyMigrationCounts()
  const copy = Object.fromEntries(
    Object.entries(counts).map(([kind, value]) => [kind, { ...value }]),
  ) as Record<
    keyof typeof counts,
    { done: number; skipped: number; waiting: number; pending: number }
  >
  for (const step of steps) copy[step.kind][step.state] += 1
  return {
    done: true,
    version: 1,
    at: 1,
    steps,
    counts: copy,
    removals: 0,
    heldMails: 0,
    oauth: { callbackPath: "/connector-hub/oauth/callback", redirectUri },
    ...over,
  }
}

const emptyView = () => viewWith([])

const waiting = (key: string, reason: string): MigrationStepView => ({
  key,
  kind: key.slice(0, key.indexOf(":")) as MigrationStepView["kind"],
  state: "waiting",
  reason: { en: reason },
  at: 1,
})

const skipped = (key: string, reason: string): MigrationStepView => ({
  key,
  kind: key.slice(0, key.indexOf(":")) as MigrationStepView["kind"],
  state: "skipped",
  reason: { en: reason },
  at: 1,
})

const doneStep = (key: string): MigrationStepView => ({
  key,
  kind: key.slice(0, key.indexOf(":")) as MigrationStepView["kind"],
  state: "done",
  at: 1,
})

function render(view: BotMigrationView) {
  const store = createStore({ status: "ready" as const, view })
  return renderToStaticMarkup(
    createElement(MigrationSection, {
      t: translateWith(en),
      confirm: async () => true,
      page: { detail: null, open() {}, replace() {}, back() {} },
      close() {},
      migration: store,
      text: (value) => value.en,
    }),
  )
}

describe("the migration report", () => {
  it("is absent when there is nothing to tell", () => {
    expect(migrationReportOf(emptyView())).toBeUndefined()
    expect(migrationNoticeOf(emptyView())).toBeUndefined()
  })

  it("lists the counts, waiting reasons and skipped items", () => {
    const view = viewWith([
      doneStep("entry:gmail"),
      waiting("connection:conn-1", "the provider is not registered yet"),
      skipped("policy:conn-2", "the account is gone"),
    ])
    const report = migrationReportOf(view)
    if (report === undefined) throw new Error("no report")
    expect(report.counts).toEqual([
      { kind: "entry", done: 1, skipped: 0, waiting: 0, pending: 0 },
      { kind: "connection", done: 0, skipped: 0, waiting: 1, pending: 0 },
      { kind: "policy", done: 0, skipped: 1, waiting: 0, pending: 0 },
    ])
    expect(report.waiting.map((step) => step.reason?.en)).toEqual([
      "the provider is not registered yet",
    ])
    expect(report.skipped.map((step) => step.key)).toEqual(["policy:conn-2"])
    expect(report.waitingCount).toBe(1)
    expect(migrationNoticeOf(view)).toEqual({ waiting: 1 })
  })

  it("keeps skipped items in the report but asks for no attention", () => {
    const view = viewWith([skipped("policy:conn-2", "the account is gone")])
    expect(migrationReportOf(view)?.skipped).toHaveLength(1)
    expect(migrationNoticeOf(view)).toBeUndefined()
  })

  it("reports what was not moved and the Google redirect URI only for a Google client", () => {
    const plain = viewWith([], { removals: 2, heldMails: 3 })
    expect(migrationReportOf(plain)).toMatchObject({ removals: 2, heldMails: 3 })
    expect(migrationReportOf(plain)?.googleRedirectUri).toBeUndefined()
    const google = viewWith([doneStep("client:google")])
    expect(migrationReportOf(google)?.googleRedirectUri).toBe(redirectUri)
    expect(migrationNoticeOf(google)).toBeUndefined()
  })
})

describe("the migration section", () => {
  it("shows the counts, reasons, removals, held mail and the Google redirect URI", () => {
    const view = viewWith(
      [
        doneStep("entry:gmail"),
        waiting("connection:conn-1", "the provider is not registered yet"),
        skipped("client:google", "the stored key is missing"),
      ],
      { removals: 2, heldMails: 3 },
    )
    const html = render(view)
    expect(html).toContain('data-dshb-migration=""')
    expect(html).toContain('data-dshb-migration-count="entry"')
    expect(html).toContain("Done 1 · Skipped 0 · Waiting 0 · Not started 0")
    expect(html).toContain("the provider is not registered yet")
    expect(html).toContain('data-dshb-migration-waiting="connection:conn-1"')
    expect(html).toContain('data-dshb-migration-skipped="client:google"')
    expect(html).toContain('data-dshb-migration-removals="2"')
    expect(html).toContain('data-dshb-migration-held="3"')
    expect(html).toContain(`data-dshb-migration-redirect="${redirectUri}"`)
    expect(html).toContain(redirectUri)
    expect(html).toContain(en["migration.oauth.hint"])
  })

  it("renders nothing when the migration has nothing to tell", () => {
    expect(render(emptyView())).toBe("")
  })
})

describe("the migration notice", () => {
  const ready = (view: BotMigrationView): { status: "ready"; view: BotMigrationView } => ({
    status: "ready",
    view,
  })

  it("shows one notice for waiting items, and none for moved or skipped items", () => {
    const store = createStore<
      | { status: "loading" }
      | { status: "ready"; view: BotMigrationView }
      | { status: "failed"; message: string }
    >({ status: "loading" })
    const notices = createNoticeStore()
    const shown: unknown[] = []
    notices.subscribe(() => {
      const current = notices.getSnapshot()
      if (current !== null) shown.push(current.notice)
    })
    const off = wireMigrationNotice(store, notices)
    store.set(ready(emptyView()))
    expect(shown).toEqual([])
    store.set(ready(viewWith([doneStep("entry:gmail")])))
    expect(shown).toEqual([])
    store.set(ready(viewWith([skipped("policy:conn-2", "gone")])))
    expect(shown).toEqual([])
    store.set(
      ready(viewWith([waiting("connection:conn-1", "waiting"), skipped("policy:conn-2", "gone")])),
    )
    expect(shown).toEqual([{ kind: "migration", waiting: 1 }])
    store.set(ready(viewWith([waiting("connection:conn-1", "still waiting")], { done: false })))
    expect(shown).toHaveLength(1)
    off()
  })

  it("shows the notice when the first ready state already needs it", () => {
    const store = createStore<
      | { status: "loading" }
      | { status: "ready"; view: BotMigrationView }
      | { status: "failed"; message: string }
    >(ready(viewWith([waiting("connection:conn-1", "waiting")])))
    const notices = createNoticeStore()
    let shown = 0
    notices.subscribe(() => {
      if (notices.getSnapshot() !== null) shown += 1
    })
    const off = wireMigrationNotice(store, notices)
    expect(shown).toBe(1)
    off()
  })
})

describe("the migration toast", () => {
  it("tells how many are waiting", () => {
    const notices = createNoticeStore()
    notices.show({ kind: "migration", waiting: 2 })
    const html = renderToStaticMarkup(
      createElement(BotNoticeToast, {
        t: translateWith(en),
        notices,
        actions: { undoArchive() {}, showArchived() {} },
      }),
    )
    expect(html).toContain('data-tone="warning"')
    expect(html).toContain('data-dshb-notice="migration"')
    expect(html).toContain("2 waiting")
  })
})

describe("the migration badge", () => {
  const badgeOf = (view: BotMigrationView) =>
    migrationBadge(createStore({ status: "ready" as const, view })).getSnapshot()

  it("warns while something is waiting", () => {
    const badge = badgeOf(viewWith([waiting("connection:conn-1", "waiting")]))
    expect(badge?.tone).toBe("warning")
    expect(badge?.label(translateWith(en))).toBe(en["migration.badge.attention"])
  })

  it("is absent when everything was moved or skipped", () => {
    expect(badgeOf(emptyView())).toBeNull()
    expect(
      badgeOf(viewWith([doneStep("entry:gmail"), skipped("policy:conn-2", "gone")])),
    ).toBeNull()
  })
})

describe("the migration section registration", () => {
  const section: GlobalSettingsSection = {
    id: "bot-core.migration",
    order: 130,
    label: () => "Migration",
    icon: () => null,
    component: () => null,
  }
  const store = createStore<
    | { status: "loading" }
    | { status: "ready"; view: BotMigrationView }
    | { status: "failed"; message: string }
  >({ status: "loading" })

  it("appears only while the migration has something to tell", () => {
    const sections = createGlobalSettingsSections()
    const off = followMigrationSection(store, sections, section)
    expect(sections.getSnapshot()).toEqual([])
    store.set({ status: "ready", view: emptyView() })
    expect(sections.getSnapshot()).toEqual([])
    store.set({ status: "ready", view: viewWith([waiting("connection:conn-1", "waiting")]) })
    expect(sections.getSnapshot().map((item) => item.id)).toEqual(["bot-core.migration"])
    store.set({ status: "ready", view: emptyView() })
    expect(sections.getSnapshot()).toEqual([])
    off()
  })
})
