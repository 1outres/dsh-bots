import { describe, expect, it } from "vitest"
import type { BotSessionModelRequest } from "../src/contract"
import type { BotFastModeBackend } from "../src/fast-mode-contract"
import { createFastMode } from "../src/host/managed/fast-mode"
import { createManagedTools } from "../src/host/managed/tools"
import type { DshWait } from "../src/host/managed/waits"
import type { OperatorMessage } from "../src/host/operator/contract"
import type { SessionToolRequest } from "../src/internal"
import type { BotModelChoice } from "../src/shared/models"
import type { BotWorkspaceGrant } from "../src/shared/workspaces"
import { fakeOperator, fakeSources, workspaceGate, world } from "./support/managed"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function backend(
  provider: string,
  options: {
    readonly supports?: (model: string) => Promise<boolean>
    readonly on?: readonly string[]
    readonly failSet?: Error
    readonly onSet?: (sessionId: string, enabled: boolean) => void
  } = {},
) {
  const on = new Set(options.on ?? [])
  const sets: [string, boolean][] = []
  const asked: string[] = []
  const value: BotFastModeBackend = {
    provider,
    supports: async (model) => {
      asked.push(model)
      return options.supports === undefined ? true : options.supports(model)
    },
    enabled: (sessionId) => on.has(sessionId),
    setEnabled: async (sessionId, enabled) => {
      options.onSet?.(sessionId, enabled)
      if (options.failSet !== undefined) throw options.failSet
      sets.push([sessionId, enabled])
      if (enabled) on.add(sessionId)
      else on.delete(sessionId)
    },
  }
  return { value, on, sets, asked }
}

const grant: BotWorkspaceGrant = {
  botId: "a",
  workspaceId: "w1",
  agentPreset: "standard",
  permission: { sandbox: "workspace-write", approval: "ask" },
  model: { kind: "fixed", provider: "p", model: "big" },
  since: 1,
}

function setup(
  options: {
    readonly allowed?: (botId: string) => boolean
    readonly backends?: BotFastModeBackend[]
    readonly models?: {
      readonly main: BotModelChoice
      readonly delegates: readonly BotModelChoice[]
    }
    readonly forked?: string
    readonly events?: string[]
  } = {},
) {
  const w = world()
  const events = options.events ?? []
  const backends = options.backends ?? []
  const allowed = options.allowed ?? (() => false)
  const fastMode = createFastMode({
    allowed: (botId) => allowed(botId),
    defaultModel: () => ({ provider: "p", model: "m" }),
    backend: (provider) => backends.find((each) => each.provider === provider),
    backends: () => backends,
  })
  const op = fakeOperator(options.forked === undefined ? {} : { forked: options.forked })
  const created: { title: string; model: BotSessionModelRequest }[] = []
  const inWorkspace: { workspaceId: string; title: string; model: BotModelChoice }[] = []
  const sent: OperatorMessage[] = []
  const enabledAtSend: boolean[] = []
  const gate = workspaceGate()
  const waits = new Map<string, DshWait[]>()
  const transcripts = new Map()
  const fake = fakeSources(transcripts)
  const originalStart = w.sessions.start
  w.sessions.start = async (botId, sessionId, startOptions) => {
    events.push("manage")
    return originalStart(botId, sessionId, startOptions)
  }
  const tools = createManagedTools({
    refusal: () => undefined,
    sessions: w.sessions,
    models: () => options.models ?? { main: { kind: "profile-default" }, delegates: [] },
    async create(_botId, title, model) {
      events.push("create")
      created.push({ title, model })
      return "s1"
    },
    async createInWorkspace(granted, workspaceOptions) {
      events.push("create")
      inWorkspace.push({ workspaceId: granted.workspaceId, ...workspaceOptions })
      return "ws2"
    },
    workspaces: (botId) =>
      botId === "a"
        ? [{ grant, workspace: { workspaceId: "w1", title: "Site", path: "/tmp/site" } }]
        : [],
    workspace: gate.gate,
    hostTrafficRefusal: () => undefined,
    route: () => ({ via: "main" }),
    attachments: async () => [],
    operator: {
      ...op.operator,
      prompt: async (message) => {
        sent.push(message)
        enabledAtSend.push(backends.some((each) => each.enabled(message.sessionId)))
        events.push("send")
      },
    },
    forks: { during: (_botId, fork) => fork() },
    commands: ["compact"],
    sources: fake.sources,
    fetch: async () => ({ path: "/x", name: "x", bytes: 0, sha256: "0".repeat(64) }),
    now: () => 0,
    activity: () => "idle",
    interactions: () => [],
    waits: (sessionId) => waits.get(sessionId) ?? [],
    answer: async () => ({ accepted: true }),
    stop: () => {},
    follow: { stopping: () => {}, ownGoalChange: (_sessionId, change) => change() },
    fastMode,
  })
  const call = async (tool: SessionToolRequest["tool"], args: unknown) =>
    tools.call("a", "t", { agentId: "m", tool, args }, new AbortController().signal)
  return {
    ...w,
    ...fake,
    tools,
    call,
    created,
    inWorkspace,
    sent,
    enabledAtSend,
    gate,
    events,
    backends,
    transcripts,
  }
}

const sourceModel = {
  modelSelection: {
    lastUsed: null,
    next: { provider: "p", model: "m" },
  },
}

describe("fast mode in session_start", () => {
  it("checks before the approval and before creation, then turns it on after management and before the instruction", async () => {
    const events: string[] = []
    let allowed = false
    let supports = true
    const p = backend("p", {
      supports: async () => supports,
      onSet: (_sessionId, enabled) => {
        if (enabled) events.push("enable")
      },
    })
    const h = setup({ allowed: () => allowed, backends: [p.value], events })
    h.gate.outsiders()
    await expect(
      h.call("session_start", {
        target: "workspace:w1",
        title: "Fix",
        instruction: "Go",
        fast_mode: true,
      }),
    ).rejects.toThrow("does not allow fast mode")
    expect(h.created).toEqual([])
    expect(h.gate.opened).toEqual([])
    allowed = true
    supports = false
    await expect(
      h.call("session_start", {
        target: "workspace:w1",
        title: "Fix",
        instruction: "Go",
        fast_mode: true,
      }),
    ).rejects.toThrow("has no fast mode")
    expect(h.created).toEqual([])
    expect(h.gate.opened).toEqual([])
    supports = true
    const starting = h.call("session_start", {
      target: "workspace:w1",
      title: "Fix",
      instruction: "Go",
      fast_mode: true,
    })
    await settle()
    expect(h.gate.opened).toHaveLength(1)
    expect(h.created).toEqual([])
    expect(p.sets).toEqual([])
    expect(h.gate.opened[0]?.detail?.en).toContain("- **Fast mode**: On")
    await h.gate.answer("allow-once")
    const started = await starting
    expect(started.text).toContain("Fast mode is on")
    expect(events).toEqual(["create", "manage", "enable", "send"])
    expect(h.enabledAtSend).toEqual([true])
    expect(h.inWorkspace).toHaveLength(1)
    expect(h.sessions.get("ws2")).toBeDefined()
  })

  it("does not send the instruction when turning fast mode on fails, and names the session", async () => {
    const p = backend("p", { failSet: new Error("provider is down") })
    const h = setup({ allowed: () => true, backends: [p.value] })
    const message = await h
      .call("session_start", {
        target: "bot",
        title: "Sum",
        instruction: "Go",
        fast_mode: true,
      })
      .then(
        () => "",
        (error: Error) => error.message,
      )
    expect(message).toContain('session "s1"')
    expect(message).toContain("was created and is managed")
    expect(message).toContain("fast mode could not be turned on")
    expect(message).toContain("instruction was not sent")
    expect(message).toContain("provider is down")
    expect(h.sessions.get("s1")).toBeDefined()
    expect(h.sent).toEqual([])
  })

  it("does not touch a backend and needs no permission when fast_mode is false or omitted", async () => {
    const p = backend("p", {
      supports: async () => {
        throw new Error("must not ask")
      },
    })
    const omitted = setup({ allowed: () => false, backends: [p.value] })
    await omitted.call("session_start", { target: "bot", title: "A", instruction: "Go" })
    const off = setup({ allowed: () => false, backends: [p.value] })
    await off.call("session_start", {
      target: "bot",
      title: "A",
      instruction: "Go",
      fast_mode: false,
    })
    expect(p.asked).toEqual([])
    expect(p.sets).toEqual([])
    expect(omitted.sessions.get("s1")).toBeDefined()
    expect(off.sessions.get("s1")).toBeDefined()
  })

  it("checks the model session_start will use for the target", async () => {
    const main = backend("p")
    const mainSetup = setup({
      allowed: () => true,
      backends: [main.value],
      models: { main: { kind: "fixed", provider: "p", model: "main" }, delegates: [] },
    })
    await mainSetup.call("session_start", {
      target: "bot",
      title: "A",
      instruction: "Go",
      fast_mode: true,
    })
    expect(main.asked).toEqual(["main"])
    const delegate = backend("p")
    const delegateSetup = setup({
      allowed: () => true,
      backends: [delegate.value],
      models: {
        main: { kind: "profile-default" },
        delegates: [{ kind: "fixed", provider: "p", model: "light" }],
      },
    })
    await delegateSetup.call("session_start", {
      target: "bot",
      title: "A",
      instruction: "Go",
      model: "p/light",
      fast_mode: true,
    })
    expect(delegate.asked).toEqual(["light"])
    const workspace = backend("p")
    const workspaceSetup = setup({ allowed: () => true, backends: [workspace.value] })
    await workspaceSetup.call("session_start", {
      target: "workspace:w1",
      title: "A",
      instruction: "Go",
      fast_mode: true,
    })
    expect(workspace.asked).toEqual(["big"])
  })

  it("checks the permission again before creating a session after an approval wait", async () => {
    let allowed = true
    const p = backend("p")
    const h = setup({ allowed: () => allowed, backends: [p.value] })
    h.gate.outsiders()
    const pending = h.call("session_start", {
      target: "workspace:w1",
      title: "Fix",
      instruction: "Go",
      fast_mode: true,
    })
    await settle()
    expect(h.gate.opened).toHaveLength(1)
    allowed = false
    await h.gate.answer("allow-once")
    await expect(pending).rejects.toThrow("does not allow fast mode")
    expect(h.created).toEqual([])
    expect(h.sessions.list()).toEqual([])
    expect(p.sets).toEqual([])
  })

  it("checks that the backend is still registered before creating a session after an approval wait", async () => {
    const p = backend("p")
    const h = setup({ allowed: () => true, backends: [p.value] })
    h.gate.outsiders()
    const pending = h.call("session_start", {
      target: "workspace:w1",
      title: "Fix",
      instruction: "Go",
      fast_mode: true,
    })
    await settle()
    expect(h.gate.opened).toHaveLength(1)
    h.backends.splice(0, h.backends.length)
    await h.gate.answer("allow-once")
    await expect(pending).rejects.toThrow('the provider "p" has no fast mode backend')
    expect(h.created).toEqual([])
    expect(p.sets).toEqual([])
  })
})

describe("session_fast_mode", () => {
  it("turns a managed session on, says when it is already on, and does not start a turn", async () => {
    const p = backend("p")
    const h = setup({ allowed: () => true, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    const on = await h.call("session_fast_mode", { session_id: "s2", enabled: true })
    expect(on.text).toBe("Fast mode is on for session s2.")
    expect(p.on.has("s2")).toBe(true)
    const again = await h.call("session_fast_mode", { session_id: "s2", enabled: true })
    expect(again.text).toBe("Fast mode is already on for session s2.")
    expect(p.sets).toEqual([["s2", true]])
    expect(h.sent).toEqual([])
  })

  it("turns off every registered backend that has it on, with no permission or model support", async () => {
    const p = backend("p", {
      on: ["s2"],
      supports: async () => {
        throw new Error("must not ask")
      },
    })
    const q = backend("q", {
      on: ["s2"],
      supports: async () => {
        throw new Error("must not ask")
      },
    })
    const h = setup({ allowed: () => false, backends: [p.value, q.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", {
      modelSelection: {
        lastUsed: null,
        next: { provider: "q", model: "m" },
      },
    })
    const off = await h.call("session_fast_mode", { session_id: "s2", enabled: false })
    expect(off.text).toBe("Fast mode is off for session s2.")
    expect(p.on.has("s2")).toBe(false)
    expect(q.on.has("s2")).toBe(false)
    expect(p.sets).toEqual([["s2", false]])
    expect(q.sets).toEqual([["s2", false]])
    expect(p.asked).toEqual([])
    expect(q.asked).toEqual([])
    const again = await h.call("session_fast_mode", { session_id: "s2", enabled: false })
    expect(again.text).toBe("Fast mode is already off for session s2.")
    expect(p.sets).toHaveLength(1)
  })

  it("turns off a session whose current model belongs to no registered provider", async () => {
    const p = backend("p", { on: ["s2"] })
    const h = setup({ allowed: () => false, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", {
      modelSelection: {
        lastUsed: null,
        next: { provider: "gone", model: "m" },
      },
    })
    const off = await h.call("session_fast_mode", { session_id: "s2", enabled: false })
    expect(off.text).toBe("Fast mode is off for session s2.")
    expect(p.on.has("s2")).toBe(false)
  })

  it("refuses to turn fast mode on without permission or when support cannot be checked", async () => {
    let allowed = false
    const p = backend("p", {
      supports: async () => {
        throw new Error("down")
      },
    })
    const h = setup({ allowed: () => allowed, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    await expect(h.call("session_fast_mode", { session_id: "s2", enabled: true })).rejects.toThrow(
      "does not allow fast mode",
    )
    allowed = true
    await expect(h.call("session_fast_mode", { session_id: "s2", enabled: true })).rejects.toThrow(
      "could not be checked for p/m: down",
    )
    expect(p.sets).toEqual([])
  })

  it("works on an archived session", async () => {
    const p = backend("p", { on: ["s2"] })
    const h = setup({ allowed: () => false, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    await h.sessions.archiveByMain("a", "s2", async () => {})
    const off = await h.call("session_fast_mode", { session_id: "s2", enabled: false })
    expect(off.text).toBe("Fast mode is off for session s2.")
    expect(p.on.has("s2")).toBe(false)
  })

  it("checks the permission again after waiting for a Workspace approval", async () => {
    let allowed = true
    const p = backend("p")
    const h = setup({ allowed: () => allowed, backends: [p.value] })
    await h.sessions.entrust("a", "ws1")
    h.projections.set("ws1", sourceModel)
    h.gate.outsiders()
    const pending = h.call("session_fast_mode", { session_id: "ws1", enabled: true })
    await settle()
    expect(h.gate.opened).toHaveLength(1)
    allowed = false
    await h.gate.answer("allow-once")
    const message = await pending.then(
      () => "",
      (error: Error) => error.message,
    )
    expect(message).toMatch(/^fast_mode: /)
    expect(message).toContain("does not allow fast mode")
    expect(p.sets).toEqual([])
  })

  it("checks that the backend is still registered after waiting for a Workspace approval", async () => {
    const p = backend("p")
    const h = setup({ allowed: () => true, backends: [p.value] })
    await h.sessions.entrust("a", "ws1")
    h.projections.set("ws1", sourceModel)
    h.gate.outsiders()
    const pending = h.call("session_fast_mode", { session_id: "ws1", enabled: true })
    await settle()
    expect(h.gate.opened).toHaveLength(1)
    h.backends.splice(0, h.backends.length)
    await h.gate.answer("allow-once")
    const message = await pending.then(
      () => "",
      (error: Error) => error.message,
    )
    expect(message).toMatch(/^fast_mode: /)
    expect(message).toContain('the provider "p" has no fast mode backend')
    expect(p.sets).toEqual([])
  })
})

describe("fast mode in session_fork", () => {
  it("copies fast mode to the fork when the source has it on", async () => {
    const p = backend("p", { on: ["s2"] })
    const h = setup({ allowed: () => true, backends: [p.value], forked: "s3" })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    const forked = await h.call("session_fork", { session_id: "s2", title: "Copy" })
    expect(forked.text).toContain("Fast mode is on")
    expect(p.on.has("s3")).toBe(true)
    expect(h.sessions.get("s3")).toBeDefined()
  })

  it("stays off and says why when the permission or the model support does not allow it", async () => {
    const p = backend("p", { on: ["s2"] })
    const denied = setup({ allowed: () => false, backends: [p.value], forked: "s3" })
    await denied.sessions.entrust("a", "s2")
    denied.projections.set("s2", sourceModel)
    const off = await denied.call("session_fork", { session_id: "s2", title: "Copy" })
    expect(off.text).toContain("Fast mode stayed off")
    expect(off.text).toContain("does not allow fast mode")
    expect(p.on.has("s3")).toBe(false)
    expect(denied.sessions.get("s3")).toBeDefined()
    const unsupported = backend("p", {
      on: ["s2"],
      supports: async () => false,
    })
    const h = setup({ allowed: () => true, backends: [unsupported.value], forked: "s3" })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    const result = await h.call("session_fork", { session_id: "s2", title: "Copy" })
    expect(result.text).toContain("Fast mode stayed off")
    expect(result.text).toContain("has no fast mode")
    expect(unsupported.on.has("s3")).toBe(false)
    expect(h.sessions.get("s3")).toBeDefined()
  })

  it("stays off and says why when support cannot be checked", async () => {
    const p = backend("p", {
      on: ["s2"],
      supports: async () => {
        throw new Error("down")
      },
    })
    const h = setup({ allowed: () => true, backends: [p.value], forked: "s3" })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    const result = await h.call("session_fork", { session_id: "s2", title: "Copy" })
    expect(result.text).toContain("Fast mode stayed off")
    expect(result.text).toContain("could not be checked")
    expect(p.on.has("s3")).toBe(false)
    expect(h.sessions.get("s3")).toBeDefined()
  })
})

describe("fast mode in session_read and session_list", () => {
  it("shows on and off in the head only while the provider is registered", async () => {
    const p = backend("p", { on: ["s2"] })
    const h = setup({ allowed: () => false, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", sourceModel)
    const on = await h.call("session_read", { session_id: "s2" })
    expect(on.text).toContain("Fast mode: on.")
    expect((on.data as { head: { fastMode?: string } }).head.fastMode).toBe("on")
    p.on.delete("s2")
    const off = await h.call("session_read", { session_id: "s2" })
    expect(off.text).toContain("Fast mode: off.")
    expect((off.data as { head: { fastMode?: string } }).head.fastMode).toBe("off")
    h.backends.splice(0, h.backends.length)
    const hidden = await h.call("session_read", { session_id: "s2" })
    expect(hidden.text).not.toContain("Fast mode")
    expect((hidden.data as { head: { fastMode?: string } }).head.fastMode).toBeUndefined()
  })

  it("does not show fast mode when reading a subagent", async () => {
    const p = backend("p", { on: ["s2", "c1"] })
    const h = setup({ allowed: () => false, backends: [p.value] })
    await h.sessions.entrust("a", "s2")
    h.projections.set("s2", {
      ...sourceModel,
      subagentCatalog: [{ id: "c1", mode: "continuable", name: "look" }],
    })
    h.projections.set("c1", {
      ...sourceModel,
      subagentCatalog: [],
    })
    const read = await h.call("session_read", { session_id: "s2", subagent: "look" })
    expect(read.text).not.toContain("Fast mode")
    expect((read.data as { head: { fastMode?: string } }).head.fastMode).toBeUndefined()
  })

  it("lists the allowed models as one line and in data, or says the owner does not allow it", async () => {
    const p = backend("p", {
      supports: async (model) => {
        if (model === "off") return false
        if (model === "err") throw new Error("down")
        return true
      },
    })
    const h = setup({
      allowed: () => true,
      backends: [p.value],
      models: {
        main: { kind: "profile-default" },
        delegates: [
          { kind: "fixed", provider: "p", model: "light" },
          { kind: "fixed", provider: "p", model: "off" },
          { kind: "fixed", provider: "p", model: "err" },
        ],
      },
    })
    const listed = await h.call("session_list", {})
    expect(listed.text).toContain(
      "Fast mode is allowed; models with it: profile-default, p/light, p/big.",
    )
    expect(listed.text).toContain("Could not check: p/err (p): down.")
    expect((listed.data as { fastMode: unknown }).fastMode).toEqual({
      allowed: true,
      supported: ["profile-default", "p/light", "p/big"],
      unchecked: [{ id: "p/err", provider: "p", reason: "down" }],
    })
    h.gate.outsiders()
    const hidden = await h.call("session_list", {})
    expect((hidden.data as { fastMode: { supported: string[] } }).fastMode.supported).toEqual([
      "profile-default",
      "p/light",
    ])
    const denied = setup({ allowed: () => false, backends: [p.value] })
    const off = await denied.call("session_list", {})
    expect(off.text).toContain("Fast mode: your owner does not allow it.")
    expect((off.data as { fastMode: unknown }).fastMode).toEqual({ allowed: false })
  })
})
