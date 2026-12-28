import type {
  ConnectorHub,
  ConnectorInquiries,
  Inquiry,
  InquiryAnswerResult,
  InquiryOrigin,
  ResolvedEntry,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createInquiryAnswers, type InquiryChannel } from "../src/host/inquiries/answers"

const bots = [{ id: "a", language: "ja" }, { id: "b" }]

const entriesByBot: Record<string, readonly unknown[]> = {
  a: [
    {
      entry: { id: "e1", connector: "gmail" },
      values: { accounts: ["c1"] },
    },
  ],
  b: [
    {
      entry: { id: "e2", connector: "outline" },
      values: { accounts: ["c2"] },
    },
  ],
}

const connections = [
  { id: "c1", label: "alice@example.com", services: ["gmail"] },
  { id: "c2", label: "Team wiki", services: ["outline"] },
]

const catalog = [
  { id: "gmail", name: { en: "Gmail", ja: "Gmail" } },
  { id: "outline", name: { en: "Outline", ja: "Outline" } },
]

function fakeInquiries() {
  const records = new Map<string, Inquiry>()
  const listeners = new Set<() => void>()
  const answers: { id: string; choice: string; origin: InquiryOrigin }[] = []
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const service: ConnectorInquiries = {
    registerOwner() {
      throw new Error("unused")
    },
    open: () =>
      [...records.values()]
        .filter((record) => record.status.state === "open")
        .sort((left, right) => left.createdAt - right.createdAt),
    get: (id) => records.get(id),
    async answer(id, choice, origin): Promise<InquiryAnswerResult> {
      answers.push({ id, choice, origin })
      const record = records.get(id)
      if (record === undefined) return { ok: false, reason: "not-found" }
      if (record.status.state !== "open") return { ok: false, reason: "closed" }
      if (!record.choices.some((item) => item.id === choice))
        return { ok: false, reason: "unknown-choice" }
      const at = 5
      const next: Inquiry = {
        ...record,
        updatedAt: at,
        status: { state: "answered", answer: { choice, at, origin } },
      }
      records.set(id, next)
      notify()
      return { ok: true, inquiry: next }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return {
    service,
    answers,
    add(record: Inquiry) {
      records.set(record.id, record)
      notify()
    },
  }
}

const question = (overrides: Partial<Inquiry> = {}): Inquiry => ({
  id: "inq-1",
  owner: "mail",
  key: "thread:1",
  title: { en: "Allow mail?", ja: "メールを許可しますか？" },
  body: "Choose one.",
  choices: [
    { id: "allow-address", label: { en: "Allow address", ja: "アドレスを許可" }, tone: "allow" },
    { id: "deny-address", label: { en: "Deny address", ja: "アドレスを拒否" }, tone: "deny" },
  ],
  context: {},
  data: null,
  createdAt: 1,
  updatedAt: 1,
  expiresAt: 10_000_000,
  status: { state: "open" },
  ...overrides,
})

function setup() {
  const fake = fakeInquiries()
  const hub = {
    inquiries: fake.service,
    targets: () => bots.map((bot) => ({ kind: "bot", id: bot.id, title: bot.id })),
    entries: {
      resolve: (target: { readonly kind: string; readonly id: string }) => ({
        target: { kind: target.kind, id: target.id, title: target.id },
        entries: (entriesByBot[target.id] ?? []) as unknown as readonly ResolvedEntry[],
      }),
    },
    accounts: { connections: () => connections },
    catalog: () => catalog,
  } as unknown as Pick<ConnectorHub, "inquiries" | "entries" | "accounts" | "catalog" | "targets">
  return { fake, answers: createInquiryAnswers({ hub, bots: () => bots }) }
}

const channel = (overrides: Partial<InquiryChannel> = {}): InquiryChannel => {
  const controller = new AbortController()
  return {
    id: "chat",
    name: "Chat",
    approvers: new Set(["1"]),
    signal: controller.signal,
    ...overrides,
  }
}

describe("connector inquiries in bot-core", () => {
  it("shows a question to the bots whose entry or account its context names, and to all bots without a context", () => {
    const { fake, answers } = setup()
    fake.add(question({ id: "by-entry", context: { entryId: "e1" }, createdAt: 1 }))
    fake.add(question({ id: "by-account", context: { connectionId: "c2" }, createdAt: 2 }))
    fake.add(question({ id: "all", createdAt: 3 }))
    expect(answers.views("a").map((view) => view.id)).toEqual(["by-entry", "all"])
    expect(answers.views("b").map((view) => view.id)).toEqual(["by-account", "all"])
    expect(answers.open("a").map((view) => view.id)).toEqual(["by-entry", "all"])
    expect(answers.find("a", "by-account")).toBeUndefined()
    expect(answers.find("b", "by-account")).toMatchObject({
      id: "by-account",
      connector: "Outline",
      account: "Team wiki",
    })
    expect(answers.find("a", "by-entry")).toMatchObject({
      connector: "Gmail",
      title: "メールを許可しますか？",
    })
    expect(answers.find("b", "all")?.title).toBe("Allow mail?")
    expect(answers.open("a")[0]?.choices[0]).toEqual({
      id: "allow-address",
      label: "アドレスを許可",
      tone: "allow",
    })
  })

  it("takes an answer from a channel only from its approvers, and passes its surface and person", async () => {
    const { fake, answers } = setup()
    fake.add(question())
    const chat = channel()
    expect(await answers.fromChannel("a", chat, "2", "inq-1", "allow-address")).toEqual({
      accepted: false,
      reason: "not-approver",
    })
    expect(fake.answers).toEqual([])
    const closing = channel({ signal: AbortSignal.abort() })
    expect(await answers.fromChannel("a", closing, "1", "inq-1", "allow-address")).toEqual({
      accepted: false,
      reason: "closing",
    })
    expect(await answers.fromChannel("a", chat, "1", "missing", "allow-address")).toEqual({
      accepted: false,
      reason: "not-found",
    })
    expect(await answers.fromChannel("a", chat, "1", "inq-1", "other")).toEqual({
      accepted: false,
      reason: "unknown-choice",
    })
    expect(await answers.fromChannel("a", chat, "1", "inq-1", "allow-address")).toMatchObject({
      accepted: true,
      inquiry: {
        id: "inq-1",
        status: {
          state: "answered",
          choice: "allow-address",
          origin: { surface: "chat", who: "1" },
        },
      },
    })
    expect(fake.answers).toEqual([
      { id: "inq-1", choice: "other", origin: { surface: "chat", who: "1" } },
      { id: "inq-1", choice: "allow-address", origin: { surface: "chat", who: "1" } },
    ])
    expect(await answers.fromChannel("a", chat, "1", "inq-1", "allow-address")).toMatchObject({
      accepted: false,
      reason: "closed",
      inquiry: { id: "inq-1", status: { state: "answered" } },
    })
    expect(answers.pendingFor("a", chat, "2")).toEqual({ ok: false, reason: "not-approver" })
    expect(answers.pendingFor("a", chat, "1")).toEqual({ ok: true, inquiries: [] })
  })

  it("takes an answer from the Web UI only from the DSH owner", async () => {
    const { fake, answers } = setup()
    fake.add(question({ context: { entryId: "e1" } }))
    expect(await answers.fromWeb(undefined, "a", "inq-1", "allow-address")).toEqual({
      accepted: false,
      reason: "not-approver",
    })
    expect(await answers.fromWeb({ kind: "liveshare" }, "a", "inq-1", "allow-address")).toEqual({
      accepted: false,
      reason: "not-approver",
    })
    expect(await answers.fromWeb({ kind: "owner" }, "b", "inq-1", "allow-address")).toEqual({
      accepted: false,
      reason: "not-found",
    })
    expect(await answers.fromWeb({ kind: "owner" }, "a", "inq-1", "allow-address")).toMatchObject({
      accepted: true,
      inquiry: { status: { state: "answered", origin: { surface: "web" } } },
    })
  })

  it("publishes each change to every bot that sees the question, in that bot's language", async () => {
    const { fake, answers } = setup()
    const changes: [string, string, string, string][] = []
    const stop = answers.subscribe((botId, view) =>
      changes.push([botId, view.id, view.status.state, view.title]),
    )
    fake.add(question())
    expect(changes).toEqual([
      ["a", "inq-1", "open", "メールを許可しますか？"],
      ["b", "inq-1", "open", "Allow mail?"],
    ])
    changes.length = 0
    fake.add(question({ id: "only-a", context: { entryId: "e1" } }))
    expect(changes).toEqual([["a", "only-a", "open", "メールを許可しますか？"]])
    changes.length = 0
    await answers.fromWeb({ kind: "owner" }, "b", "inq-1", "deny-address")
    expect(changes).toEqual([
      ["a", "inq-1", "answered", "メールを許可しますか？"],
      ["b", "inq-1", "answered", "Allow mail?"],
    ])
    stop()
  })
})
