import {
  type AnyConnectorDefinition,
  connectorTools,
  defineConnector,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it, vi } from "vitest"
import { createBotTargetKind } from "../src/host/target/kind"
import { type BotOwnToolProvider, createBotTargetSurfaces } from "../src/host/target/surface"
import { createBotToolsBridge } from "../src/host/target/tools-bridge"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

function echo(id: string, sessions: string): AnyConnectorDefinition {
  const { tool } = connectorTools<unknown, undefined>()
  return defineConnector({
    id,
    name: { en: id },
    description: { en: id },
    icon: { kind: "builtin", name: "tool" },
    sessions: { bot: sessions },
    tools: [
      tool({
        name: "echo",
        description: `Echo from ${id}.`,
        parameters: { text: { type: "string", required: true } },
        permission: { default: "allow" },
        preview: () => ({ title: "Echo", fields: [] }),
        execute: async (args) => ({ text: String(args.text) }),
      }),
    ],
  })
}

async function setup(own?: readonly BotOwnToolProvider[]) {
  const platform = await connectorHubFixture()
  platform.hub.registerConnector(echo("calendar", "working"))
  platform.hub.registerConnector(echo("desktop", "bot"))
  const handle = platform.hub.registerTargetKind(
    createBotTargetKind({
      targets: {
        list: () => [{ ...bot, title: "Bot" }],
        subscribe: () => () => {},
      },
      capabilities: () => ({
        keys: [],
        open: () => {
          throw new Error("no capability")
        },
      }),
      environmentState: () => ({ ready: true, generation: "g1" }),
      admit: () => ({ admitted: true }),
      escalate: (request) => request.permission,
      broker: { submit: async () => ({ kind: "refused", reason: "not asked" }) },
    }),
  )
  const add = (connector: string) =>
    platform.hub.entries.add({
      source: { id: "catalog", input: { connector } },
      scope: { kind: "target", target: bot },
      base: { accounts: [], settings: {}, permissions: {} },
    })
  const added = await add("calendar")
  if (!added.ok) throw new Error("could not add calendar")
  const surfaces = createBotTargetSurfaces({
    handle,
    bots: { list: () => ["b1"], subscribe: () => () => {} },
    ...(own === undefined ? {} : { own }),
  })
  return { platform, surfaces, add, calendarEntry: added.entry.id }
}

describe("the tools of the bot target surface", () => {
  it("adds the bot-core own tools and tells watchers when a provider changes", async () => {
    let changed: (() => void) | undefined
    const provider: BotOwnToolProvider = {
      tools(_botId, sessionClass) {
        if (sessionClass !== undefined && sessionClass !== "main") return []
        return [
          {
            name: "feed_events_list",
            entry: "own-entry",
            description: "List the events.",
            inputSchema: { type: "object", additionalProperties: false },
            readOnly: true,
            mayAsk: false,
          },
        ]
      },
      async call(_botId, call) {
        return { kind: "result", result: { text: `called ${call.toolName}` } }
      },
      subscribe(_botId, listener) {
        changed = listener
        return () => {
          changed = undefined
        }
      },
    }
    const { platform, surfaces } = await setup([provider])
    try {
      expect(surfaces.tools("b1", "main").map((tool) => tool.name)).toEqual([
        "calendar_echo",
        "feed_events_list",
      ])
      expect(surfaces.tools("b1", "bot").map((tool) => tool.name)).toEqual([])
      const outcome = await surfaces.call("b1", {
        sessionId: "main-1",
        sessionClass: "main",
        toolName: "feed_events_list",
        args: {},
        signal: new AbortController().signal,
      })
      expect(outcome).toEqual({ kind: "result", result: { text: "called feed_events_list" } })
      const seen: (readonly string[])[] = []
      const off = surfaces.watch("b1", (tools) => seen.push(tools.map((tool) => tool.name)))
      expect(seen.at(-1)).toEqual(["calendar_echo", "feed_events_list"])
      const count = seen.length
      changed?.()
      expect(seen).toHaveLength(count + 1)
      expect(seen.at(-1)).toEqual(["calendar_echo", "feed_events_list"])
      off()
    } finally {
      await platform.dispose()
    }
  })

  it("lists the tools that serve each session class and calls one", async () => {
    const { platform, surfaces } = await setup()
    try {
      expect(surfaces.tools("b1", "main").map((tool) => tool.name)).toEqual(["calendar_echo"])
      expect(surfaces.tools("b1", "bot")).toEqual([])
      const outcome = await surfaces.call("b1", {
        sessionId: "main-1",
        sessionClass: "main",
        toolName: "calendar_echo",
        args: { text: "hi" },
        signal: new AbortController().signal,
      })
      expect(outcome).toEqual({ kind: "result", result: { text: "hi" } })
    } finally {
      await platform.dispose()
    }
  })

  it("tells a watcher about tools added and removed, and stops when it unsubscribes", async () => {
    const { platform, surfaces, add, calendarEntry } = await setup()
    try {
      const seen: (readonly string[])[] = []
      const off = surfaces.watch("b1", (tools) => seen.push(tools.map((tool) => tool.name)))
      expect(seen.at(-1)).toEqual(["calendar_echo"])
      await add("desktop")
      await vi.waitFor(() => expect(seen.at(-1)).toEqual(["calendar_echo", "desktop_echo"]))
      await platform.hub.entries.remove(calendarEntry)
      await vi.waitFor(() => expect(seen.at(-1)).toEqual(["desktop_echo"]))
      off()
      const count = seen.length
      await add("calendar")
      await vi.waitFor(() => expect(surfaces.tools("b1").length).toBe(2))
      expect(seen).toHaveLength(count)
    } finally {
      await platform.dispose()
    }
  })
})

describe("the bot's tool bridge", () => {
  it("lists the platform tools, checks availability and calls a tool", async () => {
    const { platform, surfaces } = await setup()
    try {
      const bridge = createBotToolsBridge({
        surfaces,
        caller: (_botId, _token, agentId) =>
          agentId === "refused"
            ? { kind: "refused" as const, reason: "not of this bot" }
            : { kind: "main" as const, sessionId: agentId },
        runImages: (sessionId) => ({
          sessionId,
          async admitImage() {
            return { ok: false as const, reason: "no images" }
          },
          refs: () => [],
        }),
        shield: async (_botId, _tool, value) => value,
        pendingActionId: () => undefined,
      })
      const seen: string[][] = []
      const off = bridge.watchTools("b1", "tok", (tools) =>
        seen.push(tools.map((tool) => tool.name)),
      )
      expect(seen.at(-1)).toEqual(["calendar_echo"])
      expect(bridge.toolAvailable("b1", "tok", "main-1", "calendar_echo")).toBe(true)
      expect(bridge.toolAvailable("b1", "tok", "refused", "calendar_echo")).toBe(false)
      expect(
        await bridge.callTool(
          "b1",
          "tok",
          { agentId: "main-1", name: "calendar_echo", args: { text: "hi" } },
          new AbortController().signal,
        ),
      ).toEqual({ text: "hi", data: null })
      off()
    } finally {
      await platform.dispose()
    }
  })
})
