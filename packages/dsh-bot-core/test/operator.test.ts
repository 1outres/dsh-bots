import { describe, expect, it } from "vitest"
import type { EnvironmentFileSystem } from "../src/host/files"
import type { RelayRecord } from "../src/host/managed/domain"
import {
  createBotAccessPolicy,
  NOT_MANAGED,
  OPERATOR_SESSION_ROLE,
} from "../src/host/operator/access"
import { createAttachmentReader } from "../src/host/operator/attachments"
import type { OperatorAttachment, OperatorMessage } from "../src/host/operator/contract"
import type { DshInvokeRequest, DshPeer } from "../src/host/operator/dsh"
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
  it("binds the bot's managed sessions to the operator role, whichever route", () => {
    const sessions = [managed("s1"), managed("ws1", "a", "w1"), managed("t1", "b")]
    const policy = createBotAccessPolicy({
      managed: (botId) => sessions.filter((session) => session.botId === botId),
    })
    for (const via of ["main", "peer"] as const) {
      expect(policy.bindings(botPrincipal("a", via))).toEqual([
        { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "s1" } },
        { role: OPERATOR_SESSION_ROLE, resource: { kind: "session", id: "ws1" } },
      ])
    }
    expect(OPERATOR_SESSION_ROLE.actions).toEqual(["session/prompt"])
    expect(
      policy.explain({
        principal: botPrincipal("a", "main"),
        action: "session/prompt",
        resources: [{ kind: "session", id: "t1" }],
      }),
    ).toBe(NOT_MANAGED)
  })
})

describe("prompting a managed session", () => {
  const setup = (options: { readonly fail?: Error } = {}) => {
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
        return { accepted: true }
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
