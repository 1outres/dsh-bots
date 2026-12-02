import { describe, expect, it } from "vitest"
import type { EnvironmentFileSystem } from "../src/host/files"
import type { RelayRecord } from "../src/host/managed/domain"
import {
  createBotAccessPolicy,
  NOT_MANAGED,
  OPERATOR_SESSION_ROLE,
  OPERATOR_SUBAGENT_ROLE,
} from "../src/host/operator/access"
import { createAttachmentReader } from "../src/host/operator/attachments"
import type { OperatorAttachment, OperatorMessage } from "../src/host/operator/contract"
import { createKnownDescendants } from "../src/host/operator/descendants"
import type { DshInvokeRequest, DshPeer } from "../src/host/operator/dsh"
import { createSessionFetch, type FetchPlace } from "../src/host/operator/fetch"
import { createBotPeers } from "../src/host/operator/peers"
import { botPrincipal, botPrincipalOf } from "../src/host/operator/principal"
import { createSessionOps } from "../src/host/operator/session-ops"
import type { BotManagedSession } from "../src/shared/managed-sessions"

const managed = (sessionId: string, botId = "a", workspaceId?: string): BotManagedSession => ({
  botId,
  sessionId,
  target: workspaceId === undefined ? { kind: "bot" } : { kind: "workspace", workspaceId },
  answerer: "main",
  origin: "main",
  since: 1,
})

function fakePeer(name: string, log: string[]): DshPeer & { readonly name: string } {
  const lifetime = new AbortController()
  return {
    name,
    signal: lifetime.signal,
    async dispose() {
      log.push(`dispose ${name}`)
      lifetime.abort()
    },
  }
}

describe("the bot principal", () => {
  it("names the bot and whether the Main speaks for itself or for a peer", () => {
    expect(botPrincipal("a", "main")).toEqual({ kind: "dsh-bot", botId: "a", via: "main" })
    expect(botPrincipalOf({ kind: "dsh-bot", botId: "a", via: "peer" })).toEqual({
      kind: "dsh-bot",
      botId: "a",
      via: "peer",
    })
  })

  it("reads no principal of another kind or shape as a bot's", () => {
    for (const value of [
      undefined,
      null,
      "dsh-bot",
      { kind: "share-viewer", shareId: "s" },
      { kind: "dsh-bot", botId: "", via: "main" },
      { kind: "dsh-bot", botId: "a", via: "owner" },
      { kind: "dsh-bot", via: "main" },
    ]) {
      expect(botPrincipalOf(value)).toBeUndefined()
    }
  })
})

describe("the bots' Peers", () => {
  it("makes one Peer per bot and route, and a new one after the old one was disposed", async () => {
    const log: string[] = []
    let made = 0
    const peers = createBotPeers({
      create: (principal) => {
        made += 1
        log.push(`create ${principal.botId} ${principal.via}`)
        return fakePeer(`${principal.via}-${principal.botId}-${made}`, log)
      },
      warn: (message) => log.push(message),
    })
    const main = peers.peerOf("a", "main")
    expect(peers.peerOf("a", "main")).toBe(main)
    expect(peers.peerOf("a", "peer")).not.toBe(main)
    await main.dispose()
    expect(peers.peerOf("a", "main")).not.toBe(main)
    expect(log.filter((line) => line.startsWith("create"))).toEqual([
      "create a main",
      "create a peer",
      "create a main",
    ])
  })

  it("disposes the Peers of bots that are gone and warns when a disposal fails", async () => {
    const log: string[] = []
    const peers = createBotPeers({
      create: (principal) =>
        principal.botId === "b"
          ? {
              signal: new AbortController().signal,
              dispose: async () => {
                throw new Error("stuck")
              },
            }
          : fakePeer(`${principal.via}-${principal.botId}`, log),
      warn: (message) => log.push(message),
    })
    peers.peerOf("a", "main")
    peers.peerOf("a", "peer")
    peers.peerOf("b", "main")
    await peers.forget((botId) => botId === "a")
    expect(log).toEqual(['bot-core: could not close a Peer of bot "b": stuck'])
    await peers.forget(() => false)
    expect(log.slice(1).sort()).toEqual(["dispose main-a", "dispose peer-a"])
  })
})

describe("the access policy of bots", () => {
  it("binds the bot's managed sessions to the operator role, and a peer's route its Workspace sessions only while the owner's approval holds", () => {
    const sessions = [managed("s1"), managed("ws1", "a", "w1"), managed("t1", "b")]
    let approved = false
    const policy = createBotAccessPolicy({
      managed: (botId) => sessions.filter((session) => session.botId === botId),
      descendants: (rootId) => (rootId === "ws1" ? ["wc1"] : []),
      approved: (botId) => botId === "a" && approved,
    })
    const all = [
      { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "s1" } },
      { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "ws1" } },
      { role: OPERATOR_SUBAGENT_ROLE, resource: { kind: "session", id: "wc1" } },
    ]
    expect(policy.bindings(botPrincipal("a", "main"))).toEqual(all)
    expect(policy.bindings(botPrincipal("a", "peer"))).toEqual([
      { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "s1" } },
    ])
    approved = true
    expect(policy.bindings(botPrincipal("a", "peer"))).toEqual(all)
    expect(OPERATOR_SESSION_ROLE.actions).toEqual([
      "session/prompt",
      "session/updateQueue",
      "session/fork",
      "session/rename",
      "workspace/archiveSession",
      "workspace/unarchiveSession",
      "goals/create",
      "goals/edit",
      "goals/pause",
      "goals/resume",
      "goals/complete",
      "goals/clear",
      "commands/execute",
    ])
    expect(OPERATOR_SUBAGENT_ROLE.actions).toEqual([
      "subagents/prompt",
      "subagents/interruptByUser",
    ])
    expect(
      policy.explain({
        principal: botPrincipal("a", "main"),
        action: "session/prompt",
        resources: [{ kind: "session", id: "t1" }],
      }),
    ).toBe(NOT_MANAGED)
  })
})

describe("the subagents bot-core found under managed sessions", () => {
  it("binds the found descendants of a session the bot still manages, to the subagent role only", () => {
    const known = createKnownDescendants()
    expect(known.remember("s1", ["c1", "c2"])).toBe(true)
    expect(known.remember("s1", ["c2"])).toBe(false)
    expect(known.remember("t1", ["d1"])).toBe(true)
    let sessions = [managed("s1"), managed("t1", "b")]
    const policy = createBotAccessPolicy({
      managed: (botId) => sessions.filter((session) => session.botId === botId),
      descendants: (rootId) => known.of(rootId),
      approved: () => false,
    })
    expect(policy.bindings(botPrincipal("a", "main"))).toEqual([
      { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "s1" } },
      { role: OPERATOR_SUBAGENT_ROLE, resource: { kind: "session", id: "c1" } },
      { role: OPERATOR_SUBAGENT_ROLE, resource: { kind: "session", id: "c2" } },
    ])
    sessions = [managed("t1", "b")]
    expect(policy.bindings(botPrincipal("a", "main"))).toEqual([])
    known.keep(new Set(["t1"]))
    expect(known.of("s1")).toEqual([])
    expect(known.of("t1")).toEqual(["d1"])
  })
})

describe("prompting a managed session", () => {
  const setup = (options: { readonly fail?: Error; readonly value?: unknown } = {}) => {
    const log: string[] = []
    const invoked: DshInvokeRequest[] = []
    const relays = new Map<string, RelayRecord>()
    const uploads: string[] = []
    let next = 0
    const peers = new Map<string, DshPeer>()
    const ops = createSessionOps({
      peerOf(botId, via) {
        const key = `${via}-${botId}`
        const held = peers.get(key) ?? fakePeer(key, log)
        peers.set(key, held)
        return held
      },
      async invoke(request) {
        invoked.push(request)
        log.push(`invoke ${request.namespace}/${request.method}`)
        if (options.fail !== undefined) throw options.fail
        return "value" in options ? options.value : { accepted: true }
      },
      async upload(sessionId, attachment) {
        uploads.push(`${sessionId} ${attachment.kind} ${attachment.name}`)
        return `r-${attachment.name}`
      },
      relays: {
        async recordRelay(requestId, relay) {
          log.push(`relay ${requestId}`)
          relays.set(requestId, relay)
        },
        async dropRelay(requestId) {
          log.push(`drop ${requestId}`)
          relays.delete(requestId)
        },
      },
      timeZone: (botId) => (botId === "a" ? "Asia/Tokyo" : "UTC"),
      encodeBase64: (data) => `b64:${data.join(",")}`,
      newRequestId: () => {
        next += 1
        return `req-${next}`
      },
    })
    return { ops, log, invoked, relays, uploads, peers }
  }
  const message = (extra: Partial<OperatorMessage> = {}): OperatorMessage => ({
    botId: "a",
    sessionId: "s1",
    route: { via: "main" },
    text: "Add 1 and 2.",
    attachments: [],
    mode: "queue",
    ...extra,
  })

  it("calls session/prompt as the Main's Peer, with the text as it is and the bot's time zone", async () => {
    const h = setup()
    await h.ops.prompt(message({ mode: "steer" }))
    expect(h.invoked).toEqual([
      {
        namespace: "session",
        method: "prompt",
        peer: h.peers.get("main-a"),
        args: {
          request: {
            requestId: "req-1",
            sessionId: "s1",
            mode: "steer",
            content: [{ type: "text", text: "Add 1 and 2." }],
            clientTimeZone: "Asia/Tokyo",
          },
        },
      },
    ])
    expect(h.relays.size).toBe(0)
  })

  it("uploads each attachment to the session and cites its receipt after the text", async () => {
    const h = setup()
    const attachments: OperatorAttachment[] = [
      { kind: "image", name: "a.png", mediaType: "image/png", data: new Uint8Array([1]) },
      { kind: "file", name: "b.txt", data: new Uint8Array([2]) },
    ]
    await h.ops.prompt(message({ attachments }))
    expect(h.uploads).toEqual(["s1 image a.png", "s1 file b.txt"])
    const request = h.invoked[0]?.args.request as { content: unknown }
    expect(request.content).toEqual([
      { type: "text", text: "Add 1 and 2." },
      { type: "file", receiptId: "r-a.png" },
      { type: "file", receiptId: "r-b.txt" },
    ])
  })

  it("records a peer's relay by its request id before the call, as the Peer of peers", async () => {
    const h = setup()
    await h.ops.prompt(message({ route: { via: "peer", peerMessages: ["p_1"] } }))
    expect(h.log).toEqual(["relay req-1", "invoke session/prompt"])
    expect(h.relays.get("req-1")).toEqual({ botId: "a", sessionId: "s1", peerMessages: ["p_1"] })
    expect(h.invoked[0]?.peer).toBe(h.peers.get("peer-a"))
  })

  it("prompts a subagent through subagents/prompt, with its images inline and no relay", async () => {
    const h = setup()
    await h.ops.promptSubagent({
      botId: "a",
      sessionId: "c1",
      route: { via: "peer", peerMessages: ["p_1"] },
      text: "Look again.",
      images: [
        { kind: "image", name: "a.png", mediaType: "image/png", data: new Uint8Array([1, 2]) },
      ],
      mode: "steer",
    })
    expect(h.invoked).toEqual([
      {
        namespace: "subagents",
        method: "prompt",
        peer: h.peers.get("peer-a"),
        args: {
          request: {
            requestId: "req-1",
            childSessionId: "c1",
            delivery: "steer",
            content: [
              { type: "text", text: "Look again." },
              { type: "image", mediaType: "image/png", data: "b64:1,2", name: "a.png" },
            ],
            clientTimeZone: "Asia/Tokyo",
          },
        },
      },
    ])
    expect(h.uploads).toEqual([])
    expect(h.relays.size).toBe(0)
  })

  it("stops a subagent's turn through subagents/interruptByUser", async () => {
    const h = setup()
    await h.ops.interruptSubagent({ botId: "a", sessionId: "c1", route: { via: "main" } })
    expect(h.invoked).toEqual([
      {
        namespace: "subagents",
        method: "interruptByUser",
        peer: h.peers.get("main-a"),
        args: { childSessionId: "c1" },
      },
    ])
  })

  const target = { botId: "a", sessionId: "s1", route: { via: "main" } } as const
  const calls = (invoked: readonly DshInvokeRequest[]) =>
    invoked.map((call) => [`${call.namespace}/${call.method}`, call.args])

  it("continues a failed turn with an empty prompt, as the Web UI's Continue does", async () => {
    const h = setup()
    await h.ops.continueTurn({ ...target, route: { via: "peer", peerMessages: ["p_1"] } })
    expect(h.log).toEqual(["relay req-1", "invoke session/prompt"])
    expect(h.relays.get("req-1")).toEqual({ botId: "a", sessionId: "s1", peerMessages: ["p_1"] })
    expect(h.invoked).toEqual([
      {
        namespace: "session",
        method: "prompt",
        peer: h.peers.get("peer-a"),
        args: {
          request: {
            requestId: "req-1",
            sessionId: "s1",
            mode: "queue",
            content: [],
            clientTimeZone: "Asia/Tokyo",
          },
        },
      },
    ])
  })

  it("changes a queued message through session/updateQueue, an edit as text only", async () => {
    const h = setup()
    await h.ops.updateQueue({ ...target, itemId: "m1", action: { kind: "edit", text: "New" } })
    await h.ops.updateQueue({ ...target, itemId: "m1", action: { kind: "steer" } })
    await h.ops.updateQueue({ ...target, itemId: "m1", action: { kind: "remove" } })
    expect(calls(h.invoked)).toEqual([
      [
        "session/updateQueue",
        {
          request: {
            sessionId: "s1",
            itemId: "m1",
            action: { kind: "edit", content: [{ type: "text", text: "New" }] },
          },
        },
      ],
      [
        "session/updateQueue",
        { request: { sessionId: "s1", itemId: "m1", action: { kind: "steer" } } },
      ],
      [
        "session/updateQueue",
        { request: { sessionId: "s1", itemId: "m1", action: { kind: "remove" } } },
      ],
    ])
  })

  it("archives with its work stopped, unarchives and renames through the Web UI's Remotes", async () => {
    const h = setup()
    await h.ops.archive(target)
    await h.ops.unarchive(target)
    await h.ops.rename({ ...target, title: "Next" })
    expect(calls(h.invoked)).toEqual([
      ["workspace/archiveSession", { request: { sessionId: "s1", stopActivity: true } }],
      ["workspace/unarchiveSession", { request: { sessionId: "s1" } }],
      ["session/rename", { request: { sessionId: "s1", title: "Next" } }],
    ])
  })

  it("forks at an event or the last ended turn and returns the new session", async () => {
    const h = setup({ value: { sessionId: "s9" } })
    await expect(h.ops.fork({ ...target, atSeq: 12 })).resolves.toBe("s9")
    await expect(h.ops.fork(target)).resolves.toBe("s9")
    expect(calls(h.invoked)).toEqual([
      ["session/fork", { request: { sessionId: "s1", atSeq: 12 } }],
      ["session/fork", { request: { sessionId: "s1" } }],
    ])
    const broken = setup({ value: { accepted: true } })
    await expect(broken.ops.fork(target)).rejects.toThrow(
      "DSH's session/fork returned a value of an unexpected shape: sessionId",
    )
  })

  it("changes a goal through goals/*, by the session as agentId and the goal's ref", async () => {
    const view = {
      id: "g1",
      revision: 3,
      objective: "Ship",
      phase: "blocked",
      blockedReason: { code: "round-limit", message: "Out of rounds." },
      maxGoalRounds: 5,
      roundsStarted: 5,
      createdAt: 1,
      updatedAt: 2,
      activation: "disarmed",
    }
    const created = setup({ value: { ref: { id: "g1", revision: 1 } } })
    await expect(
      created.ops.goal({ ...target, change: { kind: "create", objective: "Ship", maxRounds: 5 } }),
    ).resolves.toEqual({ kind: "created", ref: { id: "g1", revision: 1 } })
    expect(calls(created.invoked)).toEqual([
      ["goals/create", { agentId: "s1", request: { objective: "Ship", maxGoalRounds: 5 } }],
    ])
    const changed = setup({ value: view })
    const ref = { id: "g1", revision: 2 }
    await expect(
      changed.ops.goal({ ...target, change: { kind: "edit", ref, objective: "Ship it" } }),
    ).resolves.toEqual({
      kind: "changed",
      goal: {
        id: "g1",
        revision: 3,
        objective: "Ship",
        phase: "blocked",
        blockedReason: "Out of rounds.",
        rounds: 5,
        maxRounds: 5,
      },
    })
    await changed.ops.goal({ ...target, change: { kind: "pause", ref } })
    expect(calls(changed.invoked)).toEqual([
      ["goals/edit", { agentId: "s1", ref, request: { objective: "Ship it" } }],
      ["goals/pause", { agentId: "s1", ref }],
    ])
    const cleared = setup({ value: { id: "g1", revision: 3 } })
    await expect(cleared.ops.goal({ ...target, change: { kind: "clear", ref } })).resolves.toEqual({
      kind: "cleared",
      ref: { id: "g1", revision: 3 },
    })
  })

  it("runs a command line through commands/execute and tells an unknown one apart", async () => {
    const ran = setup({ value: { commandId: "k1", result: { kind: "success", text: "Done." } } })
    await expect(ran.ops.command({ ...target, line: "/compact" })).resolves.toEqual({
      kind: "success",
      text: "Done.",
    })
    expect(calls(ran.invoked)).toEqual([
      ["commands/execute", { agentId: "s1", line: "/compact", submittedAttachments: [] }],
    ])
    const failed = setup({ value: { commandId: "k1", result: { kind: "error", text: "No." } } })
    await expect(failed.ops.command({ ...target, line: "/compact" })).resolves.toEqual({
      kind: "error",
      text: "No.",
    })
    const unknown = setup({ value: undefined })
    await expect(unknown.ops.command({ ...target, line: "/compact" })).resolves.toEqual({
      kind: "unknown",
    })
  })

  it("drops the relay when DSH refuses the prompt, and fails with DSH's reason", async () => {
    const h = setup({ fail: new Error("remote access: session/prompt: access denied") })
    await expect(
      h.ops.prompt(message({ route: { via: "peer", peerMessages: ["p_1"] } })),
    ).rejects.toThrow("access denied")
    expect(h.log).toEqual(["relay req-1", "invoke session/prompt", "drop req-1"])
    expect(h.relays.size).toBe(0)
  })
})

describe("reading attachments from the bot's workspace", () => {
  const files: Record<string, Uint8Array> = {
    "/w/notes.txt": new Uint8Array(10),
    "/w/shot.PNG": new Uint8Array(20),
    "/w/big.bin": new Uint8Array(200),
    "/w/large.png": new Uint8Array(60),
  }
  const fs = {
    resolve: async (path: string, options?: { cwd?: string }) =>
      path.startsWith("/") ? path : `${options?.cwd}/${path}`,
    processPath: (target: string) => target,
    contains: (parent: string, child: string) => child.startsWith(`${parent}/`),
    lstat: async (path: string, options?: { cwd?: string }) => {
      const absolute = path.startsWith("/") ? path : `${options?.cwd}/${path}`
      return files[absolute] === undefined
        ? undefined
        : { version: "1", type: "file", size: files[absolute].byteLength }
    },
    stat: async (target: string) =>
      files[target] === undefined
        ? undefined
        : { version: "1", type: "file", size: files[target].byteLength },
    readBytes: async (target: string) => files[target] as Uint8Array,
  } as unknown as EnvironmentFileSystem
  const reader = (environment = true) =>
    createAttachmentReader({
      environmentOf: () => (environment ? { fs, workspace: "/w" } : undefined),
      imageLimits: () => ({
        maxImageBytes: 50,
        maxImagesPerMessage: 2,
        maxMessageImageBytes: 100,
        mediaTypes: ["image/png", "image/jpeg"],
      }),
      limits: { maxCount: 3, maxFileBytes: 100, maxMessageBytes: 150 },
      signal: () => new AbortController().signal,
    })

  it("reads files and images, knowing an image by its name", async () => {
    await expect(reader().read("a", ["notes.txt", "/w/shot.PNG"])).resolves.toEqual([
      { kind: "file", name: "notes.txt", data: files["/w/notes.txt"] },
      { kind: "image", name: "shot.PNG", mediaType: "image/png", data: files["/w/shot.PNG"] },
    ])
    await expect(reader().read("a", [])).resolves.toEqual([])
  })

  it("refuses the whole list when one does not fit, naming the path", async () => {
    await expect(reader().read("a", ["notes.txt", "missing.txt"])).rejects.toThrow(
      'attachments: "missing.txt": no file at "missing.txt"',
    )
    await expect(reader().read("a", ["big.bin"])).rejects.toThrow("more than the 100")
    await expect(reader().read("a", ["large.png"])).rejects.toThrow(
      'attachments: The image "large.png" (60 B) is larger than 50 B.',
    )
    await expect(
      reader().read("a", ["notes.txt", "notes.txt", "notes.txt", "notes.txt"]),
    ).rejects.toThrow("At most 3 attachments")
  })

  it("fails when the bot's environment is not there", async () => {
    await expect(reader(false).read("a", ["notes.txt"])).rejects.toThrow(
      "the bot's environment is not available",
    )
    await expect(reader(false).read("a", [])).resolves.toEqual([])
  })
})

describe("fetching a session's file into the bot's inbox", () => {
  const hostFiles: Record<string, Uint8Array> = {
    "/host/out/report.pdf": new Uint8Array([1, 2, 3]),
    "/host/out/big.bin": new Uint8Array(200),
    "/host/out/link.pdf": new Uint8Array([1]),
  }
  const hostFs = {
    resolve: async (path: string) => path,
    processPath: (target: string) => target,
    lstat: async (path: string) =>
      hostFiles[path] === undefined
        ? undefined
        : { version: "1", type: path.endsWith("link.pdf") ? "symlink" : "file" },
    stat: async (target: string) =>
      hostFiles[target] === undefined
        ? undefined
        : { version: "1", type: "file", size: hostFiles[target].byteLength },
    readBytes: async (target: string) => hostFiles[target] as Uint8Array,
  } as unknown as EnvironmentFileSystem
  const setup = (options: { readonly inbox?: boolean } = {}) => {
    const saved: string[] = []
    const reads: string[] = []
    const fetch = createSessionFetch({
      async readImage(ref) {
        reads.push(`image ${String(ref.attachmentId)}`)
        return new Uint8Array([9, 9])
      },
      async *readFile(ref) {
        reads.push(`file ${String(ref.attachmentId)}`)
        yield new Uint8Array(60)
        yield new Uint8Array(60)
      },
      fsOf: (place: FetchPlace) => (place.kind === "host" ? hostFs : undefined),
      inboxOf: () =>
        options.inbox === false
          ? undefined
          : {
              root: "/w/.inbox",
              async save(folder, name, data) {
                saved.push(`${folder} ${name} ${data.byteLength}`)
                return `${folder}/${name}`
              },
            },
      maxBytes: 100,
      signal: () => new AbortController().signal,
    })
    return { fetch, saved, reads }
  }

  it("saves an image or a file of the log under the session's folder", async () => {
    const h = setup()
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "s1",
        place: { kind: "bot", botId: "a" },
        source: { kind: "image", ref: { attachmentId: "img1" }, name: "../shot.png", bytes: 2 },
      }),
    ).resolves.toEqual({ path: "/w/.inbox/sessions/s1/shot.png", name: "shot.png", bytes: 2 })
    expect(h.saved).toEqual(["/w/.inbox/sessions/s1 shot.png 2"])
  })

  it("reads a presented file only at its recorded path, on the Host for a Workspace", async () => {
    const h = setup()
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "ws1",
        place: { kind: "host" },
        source: {
          kind: "presented",
          file: { id: "presented-4-1", path: "/host/out/report.pdf", name: "report.pdf", turn: 1 },
        },
      }),
    ).resolves.toEqual({ path: "/w/.inbox/sessions/ws1/report.pdf", name: "report.pdf", bytes: 3 })
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "s1",
        place: { kind: "bot", botId: "a" },
        source: {
          kind: "presented",
          file: { id: "presented-4-1", path: "/host/out/report.pdf", name: "report.pdf", turn: 1 },
        },
      }),
    ).rejects.toThrow("the files of this session cannot be read now")
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "ws1",
        place: { kind: "host" },
        source: {
          kind: "presented",
          file: { id: "presented-4-2", path: "/host/out/link.pdf", name: "link.pdf", turn: 1 },
        },
      }),
    ).rejects.toThrow('session_fetch: no regular file at "/host/out/link.pdf"')
  })

  it("fails on a file larger than the limit, before or while reading it", async () => {
    const h = setup()
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "s1",
        place: { kind: "bot", botId: "a" },
        source: { kind: "file", ref: { attachmentId: "f1" }, name: "r.bin", bytes: 101 },
      }),
    ).rejects.toThrow('session_fetch: "r.bin" has 101 B, more than the 100 B limit')
    expect(h.reads).toEqual([])
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "s1",
        place: { kind: "bot", botId: "a" },
        source: { kind: "file", ref: { attachmentId: "f1" }, name: "r.bin", bytes: 10 },
      }),
    ).rejects.toThrow('session_fetch: "r.bin" has more than the 100 B limit')
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "ws1",
        place: { kind: "host" },
        source: {
          kind: "presented",
          file: { id: "presented-4-2", path: "/host/out/big.bin", name: "big.bin", turn: 1 },
        },
      }),
    ).rejects.toThrow('session_fetch: "big.bin" has 200 B, more than the 100 B limit')
    expect(h.saved).toEqual([])
  })

  it("fails when the bot's environment cannot take files", async () => {
    const h = setup({ inbox: false })
    await expect(
      h.fetch.fetch({
        botId: "a",
        sessionId: "s1",
        place: { kind: "bot", botId: "a" },
        source: { kind: "image", ref: { attachmentId: "img1" }, name: "shot.png", bytes: 2 },
      }),
    ).rejects.toThrow("the bot's environment cannot take files right now")
  })
})
