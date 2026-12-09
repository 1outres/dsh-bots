import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { AccountRow } from "../src/client/accounts/AccountRow"
import { disconnectDescriptionOf } from "../src/client/accounts/AccountsGroup"
import { accountsFailureText } from "../src/client/accounts/accounts-failure"
import { botAssignment } from "../src/client/accounts/assignment"
import { CredentialForm } from "../src/client/accounts/CredentialForm"
import {
  type CredentialDraft,
  credentialConsentNeeded,
  credentialDraftOf,
  credentialFormBlock,
  credentialRequestOf,
  draftPlainHttp,
  emptyCredentialDraft,
} from "../src/client/accounts/credential-form"
import { createSignInSeats, SignInSeatsProvider } from "../src/client/accounts/sign-in-slot"
import { reconnectLabelOf, statusLabelOf } from "../src/client/accounts/status-label"
import { ConnectionsError, createConnectionsModel } from "../src/client/connections-model"
import {
  accountsSetupNeeded,
  assignedToBot,
  providerReady,
  providerStanding,
} from "../src/client/connections-view"
import { ConnectionsSettings } from "../src/client/global-settings/ConnectionsSettings"
import { ONBOARDING_EN, ONBOARDING_JA } from "../src/client/i18n-onboarding"
import type { RemoteMount } from "../src/client/remote"
import { AccountsPage } from "../src/client/settings/AccountsPage"
import type {
  BotConnectionsSnapshot,
  ConnectionProviderView,
  CredentialConnectionView,
  CredentialMethodView,
} from "../src/shared/connections"
import { botSubject } from "../src/shared/connectors"
import { t } from "./support/client"
import { idleConnections } from "./support/connectors-client"

const notesMethod: CredentialMethodView = {
  kind: "credential",
  server: { kind: "asked", label: { en: "Notes URL" }, example: "https://notes.example.com" },
  fields: [
    { key: "api-key", kind: "secret", label: { en: "API key" }, maxLength: 40 },
    { key: "workspace", kind: "text", label: { en: "Workspace" }, required: false, maxLength: 20 },
  ],
}

const { fields } = notesMethod

const notes: ConnectionProviderView = {
  id: "notes",
  name: "Notes",
  services: [{ connectorId: "notes", name: "Notes", scopes: [] }],
  method: notesMethod,
  development: false,
}

const ann: CredentialConnectionView = {
  id: "conn-1",
  provider: "notes",
  method: "credential",
  server: "http://wiki.lan:3000/wiki",
  parameters: {},
  services: ["notes"],
  label: "Ann (wiki.lan:3000)",
  account: { subject: "t1:u1", email: "ann@notes.test" },
  status: "active",
  createdAt: 0,
  authorizedAt: 0,
  bots: ["b1"],
}

const snapshot = (connections: BotConnectionsSnapshot["connections"]): BotConnectionsSnapshot => ({
  providers: [notes],
  connections,
  attempts: [],
  removals: [],
})

function settings(value: BotConnectionsSnapshot) {
  return renderToStaticMarkup(
    createElement(SignInSeatsProvider, {
      seats: createSignInSeats(),
      children: createElement(ConnectionsSettings, {
        t,
        page: { detail: null, open() {}, replace() {}, back() {} },
        close: () => {},
        confirm: async () => false,
        text: (value) => value.en,
        connections: {
          ...idleConnections(),
          getSnapshot: () => ({ status: "ready" as const, snapshot: value }),
        },
      }),
    }),
  )
}

const row = (
  connection: CredentialConnectionView,
  text: (value: { readonly en: string; readonly ja?: string }) => string = (value) => value.en,
) =>
  renderToStaticMarkup(
    createElement(AccountRow, {
      t,
      text,
      connection,
      busy: false,
      rename: async () => ({ ok: true }) as never,
      signInAgain: () => {},
      disconnect: () => {},
    }),
  )

const formOf = (
  provider: ConnectionProviderView,
  method: CredentialMethodView,
  draft: CredentialDraft,
  target: Parameters<typeof CredentialForm>[0]["target"],
) =>
  renderToStaticMarkup(
    createElement(CredentialForm, {
      t,
      provider,
      method,
      target,
      initial: draft,
      busy: false,
      text: (value) => value.en,
      onCancel: () => {},
      onSubmit: () => {},
    }),
  )

const form = (draft: CredentialDraft, target: Parameters<typeof CredentialForm>[0]["target"]) =>
  formOf(notes, notesMethod, draft, target)

describe("credential providers in the accounts settings", () => {
  it("have no OAuth client or readiness group, and can add an account without a bot", () => {
    const html = settings(snapshot([ann]))
    expect(html).toContain('data-dshb-credential="notes"')
    expect(html).not.toContain("data-dshb-oauth")
    expect(html).not.toContain("data-dshb-managed")
    expect(html).not.toContain("data-dshb-provider-readiness")
    expect(html).toContain('data-dshb-account="ann@notes.test"')
    expect(html).toContain("data-dshb-connections-add")
  })

  it("count as set up, and leave nothing for the welcome guide to set up", () => {
    expect(providerReady(notes)).toBe(true)
    expect(providerStanding(snapshot([]), notes, assignedToBot("b1"))).toEqual({ kind: "none" })
    expect(providerStanding(snapshot([ann]), notes, assignedToBot("b1"))).toEqual({
      kind: "connected",
      count: 1,
    })
    expect(accountsSetupNeeded([notes])).toBe(false)
    expect(ONBOARDING_EN["welcome.accounts.title"]).toBe("Accounts")
    expect(ONBOARDING_JA["welcome.accounts.title"]).toBe("アカウント")
  })

  it("show the server's host and mark a server without encryption", () => {
    const plain = row(ann)
    expect(plain).toContain("wiki.lan:3000")
    expect(plain).toContain("connections.credential.unencrypted")
    const secure = row({
      ...ann,
      server: "https://wiki.example.com",
      label: "Ann (wiki.example.com)",
    })
    expect(secure).toContain("wiki.example.com")
    expect(secure).not.toContain("connections.credential.unencrypted")
  })

  it("tell why a key must be entered again in the reader's language", () => {
    const refused = {
      ...ann,
      status: "needs-reauth" as const,
      statusReason: {
        en: "Notes did not accept the key (HTTP 401)",
        ja: "Notes がキーを受け付けませんでした（HTTP 401）",
      },
    }
    expect(row(refused, (value) => value.ja ?? value.en)).toContain(
      "Notes がキーを受け付けませんでした（HTTP 401）",
    )
    expect(row(refused)).toContain("Notes did not accept the key (HTTP 401)")
    expect(row({ ...refused, status: "active" })).not.toContain("HTTP 401")
  })

  it("count an account whose key must be entered again as one that needs it, not as none", () => {
    const refused = { ...ann, status: "needs-reauth" as const }
    expect(providerStanding(snapshot([refused]), notes, assignedToBot("b1"))).toEqual({
      kind: "attention",
      count: 1,
      status: "needs-reauth",
      method: "credential",
    })
    expect(
      providerStanding(snapshot([{ ...refused, bots: [] }]), notes, assignedToBot("b1")),
    ).toEqual({
      kind: "none",
    })
  })

  it("keep the order of the accounts on the bot's page, whichever the bot uses", () => {
    const plain = { ...ann, id: "conn-1", label: "Plain", createdAt: 1, bots: [] }
    const secure = {
      ...ann,
      id: "conn-2",
      label: "Secure",
      server: "https://wiki.example.com",
      createdAt: 2,
      bots: ["b1"],
    }
    const html = renderToStaticMarkup(
      createElement(SignInSeatsProvider, {
        seats: createSignInSeats(),
        children: createElement(AccountsPage, {
          t,
          assignment: botAssignment("b1", idleConnections()),
          provider: notes,
          snapshot: snapshot([plain, secure]),
          connections: idleConnections(),
          confirm: async () => false,
          openGlobalSettings: () => {},
          text: (value) => value.en,
        }),
      }),
    )
    expect(html.indexOf("Plain")).toBeGreaterThan(-1)
    expect(html.indexOf("Plain")).toBeLessThan(html.indexOf("Secure"))
  })

  it("word the status, the menu and the disconnect for keys", () => {
    expect(statusLabelOf("needs-reauth", "credential")).toBe("connections.status.needs-key")
    expect(statusLabelOf("needs-reauth", "oauth")).toBe("connections.status.needs-reauth")
    expect(statusLabelOf("active", "credential")).toBe("connections.status.active")
    expect(reconnectLabelOf("credential")).toBe("connections.reenter")
    expect(reconnectLabelOf("managed")).toBe("connections.reconnect")
    expect(disconnectDescriptionOf("credential")).toBe("connections.confirm.disconnect.key")
    expect(disconnectDescriptionOf("oauth")).toBe("connections.confirm.disconnect.description")
    expect(disconnectDescriptionOf("managed")).toBe("connections.confirm.disconnect.description")
  })
})

describe("the credential form", () => {
  const filled: CredentialDraft = {
    ...emptyCredentialDraft(notes),
    server: "https://notes.example.com",
    values: { "api-key": "key-ann1" },
  }

  it("draws the server, the provider's fields, a name and the services", () => {
    const html = form(emptyCredentialDraft(notes), { kind: "new" })
    expect(html).toContain("Notes URL")
    expect(html).toContain('placeholder="https://notes.example.com"')
    expect(html).toContain("API key")
    expect(html).toContain("Workspace")
    expect(html).toMatch(/type="password"[^>]*data-dshb-credential-field="api-key"/)
    expect(html).toMatch(/type="text"[^>]*data-dshb-credential-field="workspace"/)
    expect(html).toContain('data-dshb-connect-service="notes"')
    expect(html).toContain("connections.connect.label")
    expect(html).not.toContain("data-dshb-credential-consent")
  })

  it("asks for a name without the optional placeholder when accounts are named", () => {
    const nameInput = (html: string) =>
      /<input[^>]*data-dshb-credential-name=""[^>]*>/.exec(html)?.[0] ?? ""
    const named = { ...notes, identity: "named" as const }
    const html = formOf(named, notesMethod, emptyCredentialDraft(named), { kind: "new" })
    expect(nameInput(html)).not.toContain("placeholder=")
    const unnamed = form(emptyCredentialDraft(notes), { kind: "new" })
    expect(nameInput(unnamed)).toContain('placeholder="connections.connect.labelPlaceholder"')
  })

  it("shows help and the http note as wrapped lines under the label, and a block as a note", () => {
    const helped: CredentialMethodView = {
      ...notesMethod,
      server: {
        kind: "asked",
        label: { en: "Notes URL" },
        help: { en: "The address without /api." },
        example: "https://notes.example.com",
      },
      fields: [
        { ...notesMethod.fields[0], help: { en: "Make it in Notes." } },
        notesMethod.fields[1],
      ],
    }
    const drawn = (draft: CredentialDraft) =>
      renderToStaticMarkup(
        createElement(CredentialForm, {
          t,
          provider: { ...notes, method: helped },
          method: helped,
          target: { kind: "new" },
          initial: draft,
          busy: false,
          text: (value) => value.en,
          onCancel: () => {},
          onSubmit: () => {},
        }),
      )
    const html = drawn({ ...filled, server: "http://wiki.lan" })
    expect(html).toContain('<span class="dshb-ui-row-detail">The address without /api.</span>')
    expect(html).toContain('<span class="dshb-ui-row-detail">Make it in Notes.</span>')
    expect(html).toContain(
      '<span class="dshb-ui-row-detail" data-tone="warning">connections.credential.plainHttp.note</span>',
    )
    expect(html).toContain('<p class="dshb-ui-note-text">connections.credential.block.consent</p>')
    expect(html).not.toContain("dshb-ui-row-meta")
    expect(drawn(filled)).not.toContain("dshb-ui-note-text")
  })

  it("asks for consent before a key goes over http", () => {
    const html = form({ ...filled, server: "http://wiki.lan" }, { kind: "new" })
    expect(html).toContain("connections.credential.plainHttp.note")
    expect(html).toContain("data-dshb-credential-consent")
    expect(html).toMatch(/disabled=""[^>]*data-dshb-credential-connect/)
    expect(form(filled, { kind: "new" })).not.toMatch(
      /disabled=""[^>]*data-dshb-credential-connect/,
    )
  })

  it("keeps the server fixed when the key is entered again", () => {
    const html = form(emptyCredentialDraft(notes), { kind: "again", connection: ann })
    expect(html).toContain("data-dshb-credential-server-fixed")
    expect(html).toContain("http://wiki.lan:3000/wiki")
    expect(html).not.toContain("data-dshb-credential-server-input")
    expect(html).not.toContain("data-dshb-connect-service")
    expect(html).toContain("data-dshb-credential-consent")
  })

  it("says what blocks the connection", () => {
    const empty = emptyCredentialDraft(notes)
    expect(credentialFormBlock(empty, fields, { kind: "new" })).toEqual({ kind: "server" })
    expect(credentialFormBlock({ ...filled, values: {} }, fields, { kind: "new" })).toEqual({
      kind: "missing",
      field: fields[0],
    })
    expect(
      credentialFormBlock({ ...filled, server: "http://wiki.lan" }, fields, { kind: "new" }),
    ).toEqual({
      kind: "consent",
    })
    expect(
      credentialFormBlock({ ...filled, server: "http://wiki.lan", consent: true }, fields, {
        kind: "new",
      }),
    ).toBeUndefined()
    expect(credentialFormBlock({ ...filled, services: [] }, fields, { kind: "new" })).toEqual({
      kind: "services",
    })
    expect(credentialFormBlock(filled, fields, { kind: "new" })).toBeUndefined()
    expect(
      credentialFormBlock({ ...empty, values: { "api-key": "k" } }, fields, {
        kind: "again",
        connection: ann,
      }),
    ).toEqual({ kind: "consent" })
  })

  it("asks for the account's name when the provider names its accounts", () => {
    const named: ConnectionProviderView = { ...notes, identity: "named" }
    const draft = { ...filled, label: "" }
    const html = formOf(named, notesMethod, draft, { kind: "new" })
    expect(html).toContain("data-dshb-credential-name")
    expect(html).toContain("connections.credential.name")
    expect(html).toContain("connections.credential.block.name")
    expect(html).toMatch(/disabled=""[^>]*data-dshb-credential-connect/)
    expect(credentialFormBlock(draft, fields, { kind: "new" }, { identity: "named" })).toEqual({
      kind: "name",
    })
    expect(credentialFormBlock(draft, fields, { kind: "new" })).toBeUndefined()
    const namedDraft = { ...draft, label: "Ann" }
    expect(
      credentialFormBlock(namedDraft, fields, { kind: "new" }, { identity: "named" }),
    ).toBeUndefined()
    expect(
      credentialRequestOf(namedDraft, "notes", { kind: "new" }, undefined, { identity: "named" }),
    ).toMatchObject({ label: "Ann" })
  })

  it("shows a fixed server with no field, asks for no consent and sends no server", () => {
    const fixed = { kind: "fixed" as const, url: "http://wiki.lan:3000/wiki" }
    const method: CredentialMethodView = { ...notesMethod, server: fixed }
    const provider: ConnectionProviderView = { ...notes, method }
    const empty = emptyCredentialDraft(provider)
    const html = formOf(provider, method, empty, { kind: "new" })
    expect(html).toContain("data-dshb-credential-server-fixed")
    expect(html).toContain("http://wiki.lan:3000/wiki")
    expect(html).not.toContain("data-dshb-credential-server-input")
    expect(html).not.toContain("data-dshb-credential-consent")
    const draft: CredentialDraft = {
      ...empty,
      values: { "api-key": "key-ann1" },
      label: "Ann",
    }
    const rules = { fixedServer: fixed.url }
    expect(credentialFormBlock(draft, fields, { kind: "new" }, rules)).toBeUndefined()
    const request = credentialRequestOf(draft, "notes", { kind: "new" }, undefined, rules)
    expect(request).toMatchObject({ provider: "notes", services: ["notes"], label: "Ann" })
    expect(request).not.toHaveProperty("server")
    expect(request).not.toHaveProperty("plainHttp")
    const again = credentialRequestOf(
      draft,
      "notes",
      { kind: "again", connection: { ...ann, server: fixed.url } },
      undefined,
      rules,
    )
    expect(again).not.toHaveProperty("plainHttp")
    expect(credentialConsentNeeded(draft, { kind: "new" }, fixed.url)).toBe(false)
  })

  it("checks each value against its field's pattern before sending, and names the field", () => {
    const keyed: CredentialMethodView = {
      ...notesMethod,
      fields: [
        {
          key: "api-key",
          kind: "secret",
          label: { en: "API key", ja: "API キー" },
          pattern: "^key-\\p{L}+$",
          maxLength: 40,
        },
        {
          key: "workspace",
          kind: "text",
          label: { en: "Workspace", ja: "ワークスペース" },
          required: false,
          pattern: "^[a-z]+$",
          maxLength: 20,
        },
      ],
    }
    const [key, workspace] = keyed.fields
    const draft = (values: Record<string, string>) => ({ ...filled, values })
    expect(
      credentialFormBlock(draft({ "api-key": "KEY-1" }), keyed.fields, { kind: "new" }),
    ).toEqual({ kind: "pattern", field: key })
    expect(
      credentialFormBlock(draft({ "api-key": "key-ann" }), keyed.fields, { kind: "new" }),
    ).toBe(undefined)
    expect(
      credentialFormBlock(draft({ "api-key": "key-änn" }), keyed.fields, { kind: "new" }),
    ).toBe(undefined)
    expect(
      credentialFormBlock(draft({ "api-key": "key-ann", workspace: "Docs" }), keyed.fields, {
        kind: "new",
      }),
    ).toEqual({ kind: "pattern", field: workspace })
    const shown = (
      values: Record<string, string>,
      text: (value: { en: string; ja?: string }) => string,
    ) =>
      renderToStaticMarkup(
        createElement(CredentialForm, {
          t,
          provider: { ...notes, method: keyed },
          method: keyed,
          target: { kind: "new" },
          initial: draft(values),
          busy: false,
          text,
          onCancel: () => {},
          onSubmit: () => {},
        }),
      )
    const ja = shown({ "api-key": "KEY-1" }, (value) => value.ja ?? value.en)
    expect(ja).toContain('data-dshb-credential-block="pattern"')
    expect(ja).toContain(
      '<p class="dshb-ui-note-text" data-tone="danger" role="alert">connections.credential.block.pattern(API キー)</p>',
    )
    expect(ja).not.toContain("does not match")
    expect(ja).toMatch(/disabled=""[^>]*data-dshb-credential-connect/)
    const missing = shown({}, (value) => value.en)
    expect(missing).toContain('data-dshb-credential-block="missing"')
    expect(missing).toContain("connections.credential.block.missing(API key)")
    expect(shown({ "api-key": "key-ann" }, (value) => value.en)).not.toContain(
      "data-dshb-credential-block",
    )
  })

  it("fills in the kept values when the key is entered again", () => {
    const kept = { ...ann, parameters: { workspace: "docs" } }
    const draft = credentialDraftOf(notes, { kind: "again", connection: kept })
    expect(draft.values).toEqual({ workspace: "docs" })
    expect(form(draft, { kind: "again", connection: kept })).toContain('value="docs"')
    expect(
      credentialRequestOf(
        { ...draft, consent: true, values: { ...draft.values, "api-key": "k2" } },
        "notes",
        { kind: "again", connection: kept },
        undefined,
      ),
    ).toMatchObject({ values: { workspace: "docs", "api-key": "k2" } })
    expect(credentialDraftOf(notes, { kind: "new" })).toEqual(emptyCredentialDraft(notes))
  })

  it("asks for consent for every http URL, however it is written", () => {
    const empty = emptyCredentialDraft(notes)
    for (const server of [
      "http://wiki.lan",
      "HTTP://wiki.lan",
      "http:wiki.lan",
      "http:/wiki.lan",
    ]) {
      expect(draftPlainHttp({ ...empty, server }, { kind: "new" }, undefined)).toBe(true)
    }
    for (const server of ["https://wiki.lan", "wiki.lan", "", "http"]) {
      expect(draftPlainHttp({ ...empty, server }, { kind: "new" }, undefined)).toBe(false)
    }
  })

  it("reads only the values that were typed, not names that every object has", () => {
    const team = {
      ...notesMethod,
      fields: [
        ...fields,
        {
          key: "constructor",
          kind: "text" as const,
          label: { en: "Team" },
          required: true,
          maxLength: 9,
        },
      ],
    }
    expect(
      credentialFormBlock(
        { ...emptyCredentialDraft(notes), server: "https://x", values: { "api-key": "k" } },
        team.fields,
        { kind: "new" },
      ),
    ).toEqual({ kind: "missing", field: team.fields[2] })
    const html = renderToStaticMarkup(
      createElement(CredentialForm, {
        t,
        provider: { ...notes, method: team },
        method: team,
        target: { kind: "new" },
        initial: emptyCredentialDraft(notes),
        busy: false,
        text: (value) => value.en,
        onCancel: () => {},
        onSubmit: () => {},
      }),
    )
    expect(html).not.toContain("function")
  })

  it("makes the request from the draft", () => {
    expect(
      credentialRequestOf(
        {
          ...filled,
          server: " http://wiki.lan ",
          consent: true,
          label: " Work ",
          values: { "api-key": "k", workspace: "" },
        },
        "notes",
        { kind: "new" },
        botSubject("b1"),
      ),
    ).toEqual({
      provider: "notes",
      services: ["notes"],
      server: "http://wiki.lan",
      values: { "api-key": "k" },
      plainHttp: true,
      label: "Work",
      subject: botSubject("b1"),
    })
    expect(
      credentialRequestOf(
        { ...filled, consent: true, values: { "api-key": "k2" } },
        "notes",
        { kind: "again", connection: ann },
        undefined,
      ),
    ).toEqual({
      provider: "notes",
      connectionId: "conn-1",
      values: { "api-key": "k2" },
      plainHttp: true,
    })
  })
})
describe("a key check that does not pass", () => {
  const view = { ...ann }
  const mounted = (connectCredential: unknown): Promise<RemoteMount> =>
    Promise.resolve({
      status: "mounted",
      remote: {
        botConnections: {
          botMcpServers: {} as never,
          watch: () => ({
            dispose() {},
            async *[Symbol.asyncIterator]() {
              await new Promise(() => {})
            },
          }),
          connectCredential,
        },
      } as never,
    })

  it("reaches the browser in both languages and is shown in the reader's", async () => {
    const reason = { en: "Notes refused the key", ja: "Notes がキーを断りました" }
    const connectCredential = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: { connected: true, view } })
      .mockResolvedValueOnce({ ok: true, value: { connected: false, reason } })
    const model = createConnectionsModel(mounted(connectCredential))
    const request = { provider: "notes", connectionId: "conn-1", values: { "api-key": "k" } }
    await expect(model.connectCredential(request)).resolves.toBe(view)
    const failure = await model.connectCredential(request).then(
      () => undefined,
      (cause: unknown) => cause,
    )
    expect(failure).toBeInstanceOf(ConnectionsError)
    expect((failure as ConnectionsError).failure).toEqual({
      kind: "check",
      message: "Notes refused the key",
      reason,
    })
    expect(accountsFailureText(t, (text) => text.ja ?? text.en, failure)).toBe(
      "Notes がキーを断りました",
    )
    expect(accountsFailureText(t, (text) => text.ja ?? text.en, new Error("offline"))).toBe(
      t("error.generic", { message: "offline" }),
    )
    model.dispose()
  })
})
