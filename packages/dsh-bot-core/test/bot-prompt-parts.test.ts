import { describe, expect, it } from "vitest"
import { WORKSPACE_FILES_VERSION, type WorkspaceFilesVersion } from "../src/host/domain"
import type { PeerMembership } from "../src/host/peers/groups"
import { peerMachineOf } from "../src/host/peers/machine"
import { createPromptFacts, type PromptPeerDeps, peerFactsOf } from "../src/host/prompt/facts"
import { renderPeerGroup } from "../src/host/prompt/peers"
import { BOT_PEER_GROUP_CONTEXT, BOT_PROMPT_SECTIONS } from "../src/host/prompt/sections"
import { sessionKindOf } from "../src/host/prompt/session-kind"
import { renderStatus } from "../src/host/prompt/status"
import type { WritableFileSystem } from "../src/host/workspace-files"
import { AGENTS_MD, createWorkspaceFiles, HEARTBEAT_MD, SOUL_MD } from "../src/host/workspace-files"
import type { BotPeerFacts, BotPromptFacts } from "../src/internal"
import type { BotConnectorView } from "../src/shared/connectors"

const agent = (id: string, parentSession?: string) => ({
  id,
  session: { header: parentSession === undefined ? {} : { parentSession } },
})

const records = {
  isMain: (botId: string, sessionId: string) => botId === "a" && sessionId === "main",
  isScheduleRun: (botId: string, sessionId: string) => botId === "a" && sessionId === "run",
  isRecorded: (botId: string, sessionId: string) =>
    botId === "a" && ["main", "run", "side", "task"].includes(sessionId),
  isStartedByMain: (botId: string, sessionId: string) => botId === "a" && sessionId === "task",
  reviewed: (botId: string, sessionId: string) =>
    botId === "a" && sessionId === "review" ? ("main" as const) : undefined,
  curating: (botId: string, sessionId: string) => botId === "a" && sessionId === "curator",
}

describe("sessionKindOf", () => {
  it("reads the kind from bot-core's records", () => {
    expect(sessionKindOf(records, "a", agent("main"))).toBe("main")
    expect(sessionKindOf(records, "a", agent("run"))).toBe("schedule")
    expect(sessionKindOf(records, "a", agent("side"))).toBe("web")
    expect(sessionKindOf(records, "a", agent("task"))).toBe("delegated")
    expect(sessionKindOf(records, "a", agent("child", "main"))).toBe("subagent")
  })

  it("reads a background skill review as the session it reviews, before its subagent header", () => {
    expect(sessionKindOf(records, "a", agent("review", "main"))).toBe("main")
  })

  it("reads a skill curation as kind curator, before its subagent header", () => {
    expect(sessionKindOf(records, "a", agent("curator", "main"))).toBe("curator")
  })

  it("refuses a session bot-core never recorded as the bot's", () => {
    expect(() => sessionKindOf(records, "a", agent("stranger"))).toThrow("not recorded")
    expect(() => sessionKindOf(records, "b", agent("main"))).toThrow("not recorded")
  })
})

const connector = (
  name: string,
  enabled: boolean,
  readiness: BotConnectorView["readiness"],
  accounts?: BotConnectorView["accounts"],
): BotConnectorView =>
  ({
    connector: { name },
    enabled,
    readiness,
    ...(accounts === undefined ? {} : { accounts }),
  }) as unknown as BotConnectorView

const RESEARCH: PeerMembership = {
  groupId: "grp-1",
  group: { name: "Research", purpose: "Papers", createdAt: 1 },
  member: { groupId: "grp-1", role: "search", joinedAt: 1 },
  peers: [
    { botId: "nova", member: { groupId: "grp-1", role: "drafts", joinedAt: 2 } },
    { botId: "gone", member: { groupId: "grp-1", role: "old", joinedAt: 3 } },
    { botId: "pico", member: { groupId: "grp-1", role: "", joinedAt: 4 } },
  ],
}

const peerDeps = (membership: PeerMembership | undefined): PromptPeerDeps => ({
  membership: (botId) => (botId === "a" ? membership : undefined),
  bot: (botId) =>
    botId === "nova"
      ? { state: "listed", name: "Nova" }
      : botId === "pico"
        ? { state: "listed", name: "Pico" }
        : { state: "missing" },
  machine: (botId) => (botId === "nova" ? "ready" : "starting"),
  pausedUntil: (botId, peerId) => (botId === "a" && peerId === "pico" ? 100 : undefined),
  timezone: () => "UTC",
})

describe("createPromptFacts", () => {
  const facts = createPromptFacts({
    peers: peerDeps(undefined),
    sealed: (botId, token) => botId === "a" && token === "t",
    agent: (agentId) =>
      agentId === "ghost" ? undefined : agent(agentId, agentId === "child" ? "main" : undefined),
    botOf: (live) => (live.id === "other" ? "b" : "a"),
    kind: records,
    management: (_botId, sessionId) =>
      sessionId === "task" || sessionId === "main" ? { answerer: "main" } : undefined,
    botName: (botId) => (botId === "a" ? "Mia" : undefined),
    language: (botId) => (botId === "a" ? "ja" : undefined),
    channels: () => [{ name: "Discord", formatHint: "hint" }],
    logins: () => false,
    feedback: (botId) => botId === "a",
    channelStatus: () => [{ name: "Discord", status: { state: "connected" }, owners: [] }],
    connectors: () => [
      connector("Gmail", true, { state: "ready", since: 1 }, [
        {
          connectionId: "c1",
          label: "Work",
          email: "w@example.com",
          method: "oauth",
          status: "active",
          granted: true,
        },
        {
          connectionId: "c2",
          label: "Old",
          method: "oauth",
          status: "needs-reauth",
          granted: true,
        },
        { connectionId: "c3", label: "Narrow", method: "oauth", status: "active", granted: false },
        { connectionId: "c4", label: "Home", method: "oauth", status: "active", granted: true },
      ]),
      connector("Desktop", false, { state: "disabled" }),
    ],
    web: () => ({ search: { state: "disabled" }, fetch: { state: "disabled" } }),
    toolOffers: (botId) =>
      botId === "a"
        ? [
            { family: "session", name: "session_start", sessions: ["main"] },
            {
              family: "gcal",
              name: "gcal_list_events",
              sessions: ["main", "web", "delegated", "schedule"],
            },
          ]
        : [],
  })

  it("tells the bot's name, the session's kind and the enabled connectors with their usable accounts", () => {
    expect(facts("a", "t", "side")).toEqual({
      botName: "Mia",
      language: "ja",
      logins: false,
      feedback: true,
      session: "web",
      mainTools: [],
      channels: [{ name: "Discord", formatHint: "hint" }],
      status: {
        channels: [{ name: "Discord", status: { state: "connected" }, owners: [] }],
        connectors: [
          {
            name: "Gmail",
            readiness: { state: "ready", since: 1 },
            accounts: ["w@example.com", "Home"],
          },
        ],
        web: { search: { state: "disabled" }, fetch: { state: "disabled" } },
      },
    })
  })

  it("tells how the Main session manages a session it manages, never of the Main itself", () => {
    expect(facts("a", "t", "task")).toMatchObject({
      session: "delegated",
      management: { answerer: "main" },
    })
    expect(facts("a", "t", "main").management).toBeUndefined()
  })

  it("offers feedback in the bot's Main, Web, delegated and schedule sessions and their reviews only", () => {
    for (const agentId of ["main", "side", "task", "run", "review"]) {
      expect(facts("a", "t", agentId).feedback, agentId).toBe(true)
    }
    expect(facts("a", "t", "child").feedback).toBe(false)
    expect(facts("a", "t", "curator").feedback).toBe(false)
  })

  it("tells the Main and the sessions it hands work to which of its tools only the Main has", () => {
    for (const agentId of ["main", "task", "run"]) {
      expect(facts("a", "t", agentId).mainTools, agentId).toEqual(["session_start"])
    }
    for (const agentId of ["side", "child", "curator"]) {
      expect(facts("a", "t", agentId).mainTools, agentId).toEqual([])
    }
  })

  it("refuses another revision's token, another bot's Agent and an Agent that is not live", () => {
    expect(() => facts("a", "old", "side")).toThrow("was not registered")
    expect(() => facts("a", "t", "other")).toThrow("does not run a session")
    expect(() => facts("a", "t", "ghost")).toThrow("does not run a session")
  })
})

describe("peerMachineOf", () => {
  it("reads a ready environment as ready, one being prepared as starting and any other as stopped", () => {
    expect(peerMachineOf({ ready: true })).toBe("ready")
    expect(peerMachineOf({ ready: false, problem: "preparing", pending: true })).toBe("starting")
    expect(peerMachineOf({ ready: false, problem: "could not be prepared" })).toBe("stopped")
  })
})

describe("peerFactsOf", () => {
  it("tells the group, the bot's role and each listed peer with its machine and pause", () => {
    expect(peerFactsOf(peerDeps(RESEARCH), "a")).toEqual({
      group: "Research",
      purpose: "Papers",
      role: "search",
      peers: [
        { botId: "nova", name: "Nova", role: "drafts", machine: "ready" },
        { botId: "pico", name: "Pico", role: "", machine: "starting", pausedUntil: 100 },
      ],
      timezone: "UTC",
    })
  })

  it("tells a group's pause and nothing for a bot in no group", () => {
    const paused: PeerMembership = {
      ...RESEARCH,
      group: { ...RESEARCH.group, paused: { reason: "limit", at: 1, detail: "group" } },
    }
    expect(peerFactsOf(peerDeps(paused), "a")?.paused).toBe("limit")
    expect(peerFactsOf(peerDeps(RESEARCH), "b")).toBeUndefined()
  })
})

describe("renderPeerGroup", () => {
  const facts: BotPeerFacts = {
    group: "Re[search]",
    purpose: "Collect papers.\nSummarize them.",
    role: "literature search.",
    peers: [
      { botId: "nova-id", name: "Nova", role: "drafts", machine: "ready" },
      {
        botId: "pico-id",
        name: "Pico",
        role: "",
        machine: "stopped",
        pausedUntil: Date.UTC(2026, 0, 1, 5, 30),
      },
      { botId: "kai-id", name: "Kai", role: "maps", machine: "starting" },
    ],
    timezone: "Asia/Tokyo",
  }

  it("lists each peer with its id, role and machine, and the pauses in the bot's time zone", () => {
    expect(renderPeerGroup(facts, { mainSession: true })).toBe(
      [
        'Peer bots (group "Research"):',
        "- Purpose: Collect papers. Summarize them.",
        "- Your role: literature search.",
        "- Nova (bot nova-id): drafts. Ready.",
        "- Pico (bot pico-id): no role given. Its machine is stopped; messages wait for it for up to 24 hours.",
        "- Kai (bot kai-id): maps. Its machine is starting.",
        "- Messages between you and Pico are paused until 14:30.",
      ].join("\n"),
    )
  })

  it("says when nobody else is in the group, how the group is paused, and that a side session cannot send", () => {
    const alone = { ...facts, purpose: "", role: "", peers: [] }
    expect(renderPeerGroup({ ...alone, paused: "owner" }, { mainSession: false })).toBe(
      [
        'Peer bots (group "Research"):',
        "- Purpose: none given.",
        "- Your role: none given.",
        "- No other bots are in this group yet.",
        "- Messages in this group are paused by your owner.",
        "- You can message them only from your Main session.",
      ].join("\n"),
    )
    expect(renderPeerGroup({ ...alone, paused: "limit" }, { mainSession: true })).toContain(
      "- Messages in this group are paused after too many messages; your owner can resume them.",
    )
  })
})

describe("renderStatus", () => {
  it("names every channel, connector and web lookup state", () => {
    expect(
      renderStatus({
        channels: [
          {
            name: "Discord",
            status: {
              state: "connected",
              people: { "1": { displayName: "Alice [owner]", handle: "alice, owner" } },
            },
            owners: ["1", "2"],
          },
          { name: "Telegram", status: { state: "failed", message: "bad token" }, owners: [] },
          { name: "Slack", status: { state: "incomplete", missing: ["token"] }, owners: ["3"] },
        ],
        connectors: [
          { name: "Gmail", readiness: { state: "ready", since: 1 }, accounts: ["a@example.com"] },
          {
            name: "Desktop",
            readiness: { state: "preparing", since: 1, stage: { kind: "queued", since: 1 } },
            accounts: [],
          },
          {
            name: "Calendar",
            readiness: { state: "unavailable", cause: "accounts", reason: "no account" },
            accounts: [],
          },
          { name: "Browser", readiness: { state: "failed", reason: "boom", at: 1 }, accounts: [] },
        ],
        web: {
          search: { state: "ready", backend: "exa" },
          fetch: { state: "unavailable", backend: "exa", reason: "not-registered" },
        },
      }),
    ).toBe(
      [
        "Bot status:",
        "- Chat channels: Discord (connected; owners: Alice owner (@aliceowner), 1 more whose names are unknown), Telegram (connection failed: bad token; no owner listed: nobody there can instruct you as your owner), Slack (settings incomplete; owners: 1 listed, names known once connected)",
        "- Connectors: Gmail (ready; a@example.com), Desktop (preparing), Calendar (unavailable: no account), Browser (failed: boom)",
        "- Web lookup: search only; fetch is unavailable (not-registered)",
      ].join("\n"),
    )
  })

  it("still lists every item when there is nothing", () => {
    expect(
      renderStatus({
        channels: [],
        connectors: [],
        web: { search: { state: "disabled" }, fetch: { state: "disabled" } },
      }),
    ).toBe("Bot status:\n- Chat channels: none\n- Connectors: none\n- Web lookup: off")
  })
})

describe("BOT_PROMPT_SECTIONS", () => {
  const base: BotPromptFacts = {
    botName: "Mia",
    session: "main",
    mainTools: [],
    channels: [{ name: "Discord", formatHint: "tables do not render." }, { name: "Plain" }],
    logins: false,
    feedback: false,
    status: {
      channels: [],
      connectors: [],
      web: { search: { state: "disabled" }, fetch: { state: "disabled" } },
    },
  }
  const peerGroup: BotPeerFacts = {
    group: "Lab",
    purpose: "",
    role: "",
    peers: [{ botId: "n", name: "Nova", role: "", machine: "ready" }],
    timezone: "UTC",
  }
  const textOf = (name: string, facts: BotPromptFacts) =>
    BOT_PROMPT_SECTIONS.find((part) => part.name === name)?.text(facts)

  it("gives the peer bots section to the Main session only, with the same text in or out of a group", () => {
    expect(textOf("bot:peers", base)).toContain("## Peer bots")
    for (const session of ["web", "delegated", "schedule", "subagent", "curator"] as const) {
      expect(textOf("bot:peers", { ...base, session })).toBe("")
    }
    const grouped = { ...base, peers: { ...peerGroup, peers: [] } }
    for (const part of BOT_PROMPT_SECTIONS) {
      for (const session of ["main", "web", "delegated"] as const) {
        expect(part.text({ ...grouped, session })).toBe(part.text({ ...base, session }))
      }
    }
  })

  it("names other bots in the environment of every session but subagents and the curator", () => {
    for (const session of ["main", "web", "delegated", "schedule"] as const) {
      expect(textOf("bot:environment", { ...base, session })).toContain("other bots")
    }
    for (const session of ["subagent", "curator"] as const) {
      expect(textOf("bot:environment", { ...base, session })).not.toContain("other bots")
    }
  })

  it("lists the group in the context of the Main and Web sessions only", () => {
    const grouped = { ...base, peers: peerGroup }
    expect(BOT_PEER_GROUP_CONTEXT.text(grouped)).toContain('Peer bots (group "Lab")')
    expect(BOT_PEER_GROUP_CONTEXT.text({ ...grouped, session: "web" })).toContain(
      "only from your Main session",
    )
    expect(BOT_PEER_GROUP_CONTEXT.text({ ...grouped, session: "delegated" })).toBe("")
    expect(BOT_PEER_GROUP_CONTEXT.text(base)).toBe("")
  })

  it("gives the Spaces section to every working session, telling the others which Space tools only the Main and Web have", () => {
    const main = textOf("bot:spaces", base)
    expect(main).toContain("## Spaces")
    expect(textOf("bot:spaces", { ...base, session: "web" })).toBe(main)
    expect(main).not.toContain("space_visitor_writes")
    for (const session of ["delegated", "schedule"] as const) {
      expect(textOf("bot:spaces", { ...base, session })).toBe(
        `${main}\n- This session has no space_delete, space_link, space_visibility or space_visitor_writes: they are in your Main session and the sessions your owner opens. What a page sends reaches your Main session, not this one. When a Space needs one of those tools, say so in what you return to your Main session.`,
      )
    }
    for (const session of ["subagent", "curator"] as const) {
      expect(textOf("bot:spaces", { ...base, session })).toBe("")
    }
  })

  it("ends the messages section with each channel's formatting line", () => {
    expect(textOf("bot:messages", base)?.endsWith("\n- Discord: tables do not render.")).toBe(true)
  })

  it("writes the Memory section in the bot's language, and leaves it out of subagents", () => {
    expect(textOf("bot:memory", { ...base, language: "ja" })).toContain(
      "Write your notes in Japanese: their titles, aliases, summaries and text.",
    )
    expect(textOf("bot:memory", base)).toContain(
      "Write your notes in the language your owner writes in: their titles, aliases, summaries and text.",
    )
    expect(textOf("bot:memory", { ...base, language: "ja", session: "subagent" })).toBe("")
    expect(textOf("bot:memory", { ...base, language: "ja", session: "curator" })).toBe("")
    expect(textOf("bot:memory", { ...base, language: "ja", session: "schedule" })).not.toBe("")
  })

  it("leaves the messages out of schedule runs and subagents, and the workspace files out of subagents", () => {
    expect(textOf("bot:messages", { ...base, session: "schedule" })).toBe("")
    expect(textOf("bot:messages", { ...base, session: "subagent" })).toBe("")
    expect(textOf("bot:workspace-files", { ...base, session: "schedule" })).not.toBe("")
    expect(textOf("bot:workspace-files", { ...base, session: "subagent" })).toBe("")
  })
})

function memoryFs(files: Map<string, string>, fail?: string): WritableFileSystem {
  const path = (target: object) => (target as { path: string }).path
  return {
    resolve: async (name, options) => ({ path: `${options?.cwd}/${name}` }),
    processPath: path,
    contains: () => true,
    stat: async () => undefined,
    lstat: async (name, options) =>
      files.has(`${options?.cwd}/${name}`) ? { version: "1", type: "file" } : undefined,
    streamText: async () => (async function* () {})(),
    readBytes: async () => new Uint8Array(),
    readByteRange: async () => new Uint8Array(),
    listDir: async () => [],
    async writeText(target, content, expected) {
      expect(expected).toEqual({ kind: "createIfAbsent" })
      if (path(target).endsWith(fail ?? "\0")) throw new Error("disk full")
      if (files.has(path(target))) throw new Error("exists")
      files.set(path(target), content)
    },
  }
}

describe("createWorkspaceFiles", () => {
  const setup = (
    files: Map<string, string>,
    options: { fail?: string; fs?: boolean; placed?: WorkspaceFilesVersion } = {},
  ) => {
    const marked: string[] = []
    const placed = new Map<string, WorkspaceFilesVersion>(
      options.placed === undefined ? [] : [["a", options.placed]],
    )
    const workspaceFiles = createWorkspaceFiles({
      fsOf: () => (options.fs === false ? undefined : memoryFs(files, options.fail)),
      workspace: () => "/home/bot/workspace",
      version: WORKSPACE_FILES_VERSION,
      placed: (botId) => placed.get(botId),
      async mark(botId, version) {
        marked.push(botId)
        placed.set(botId, version)
      },
    })
    return { workspaceFiles, marked }
  }
  const signal = new AbortController().signal

  it("gives every named thing its own note in the starting AGENTS.md", () => {
    expect(AGENTS_MD).toContain("## Remembering")
    expect(AGENTS_MD).toContain(
      "Every person, place, organization or other named thing gets its own note",
    )
    expect(AGENTS_MD).toContain(
      "Each fact lives in one note; other notes link to it instead of repeating it.",
    )
  })

  it("places AGENTS.md, SOUL.md and HEARTBEAT.md once, through the environment's file system", async () => {
    const files = new Map<string, string>()
    const { workspaceFiles, marked } = setup(files)
    await Promise.all([workspaceFiles.ensure("a", signal), workspaceFiles.ensure("a", signal)])
    expect(files).toEqual(
      new Map([
        ["/home/bot/workspace/AGENTS.md", AGENTS_MD],
        ["/home/bot/workspace/SOUL.md", SOUL_MD],
        ["/home/bot/workspace/HEARTBEAT.md", HEARTBEAT_MD],
      ]),
    )
    expect(marked).toEqual(["a"])
    files.clear()
    await workspaceFiles.ensure("a", signal)
    expect(files.size).toBe(0)
  })

  it("places only the files added since the version a bot already has", async () => {
    const files = new Map<string, string>()
    const { workspaceFiles, marked } = setup(files, { placed: 1 })
    await workspaceFiles.ensure("a", signal)
    expect(files).toEqual(new Map([["/home/bot/workspace/HEARTBEAT.md", HEARTBEAT_MD]]))
    expect(marked).toEqual(["a"])
  })

  it("keeps a file that is already there", async () => {
    const files = new Map([["/home/bot/workspace/SOUL.md", "# Mine"]])
    const { workspaceFiles } = setup(files)
    await workspaceFiles.ensure("a", signal)
    expect(files.get("/home/bot/workspace/SOUL.md")).toBe("# Mine")
    expect(files.get("/home/bot/workspace/AGENTS.md")).toBe(AGENTS_MD)
  })

  it("records nothing when a file cannot be written or the environment is not there", async () => {
    const failing = setup(new Map(), { fail: "SOUL.md" })
    await expect(failing.workspaceFiles.ensure("a", signal)).rejects.toThrow("disk full")
    expect(failing.marked).toEqual([])
    const absent = setup(new Map(), { fs: false })
    await expect(absent.workspaceFiles.ensure("a", signal)).rejects.toThrow("not available")
    expect(absent.marked).toEqual([])
  })
})
