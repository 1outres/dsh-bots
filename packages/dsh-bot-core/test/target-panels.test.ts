import {
  type ConnectorJson,
  type ConnectorStatus,
  connectorStream,
  connectorTools,
  defineConnector,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createBotTargetKind } from "../src/host/target/kind"
import { createBotConnectorPanels } from "../src/host/target/panels"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }
const OWNER = { kind: "owner" }

async function* uplinkOf(items: readonly ConnectorJson[]): AsyncGenerator<ConnectorJson> {
  for (const item of items) yield item
}

async function setup() {
  const platform = await connectorHubFixture()
  platform.hub.registerTargetKind(
    createBotTargetKind({
      targets: { list: () => [{ ...bot, title: "Bot" }], subscribe: () => () => {} },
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
  let status: ConnectorStatus = { text: { en: "Idle" }, tone: "neutral" }
  const statusListeners = new Set<(target: TargetRef) => void>()
  const setStatus = (next: ConnectorStatus) => {
    status = next
    for (const listener of statusListeners) listener(bot)
  }
  const { tool } = connectorTools<unknown, undefined>()
  const look = tool({
    name: "look",
    description: "Look.",
    parameters: {},
    permission: { default: "allow" },
    preview: () => ({ title: "Look", fields: [] }),
    execute: async () => ({ text: "ok" }),
  })
  platform.hub.registerConnector(
    defineConnector({
      id: "screen",
      name: { en: "Screen", ja: "画面" },
      description: { en: "Screen" },
      icon: { kind: "builtin", name: "desktop" },
      tools: [look],
      panel: {
        title: { en: "Desktop", ja: "デスクトップ" },
        icon: { kind: "builtin", name: "desktop" },
        presentation: "popover",
        streams: [
          connectorStream<{ say: string }>({
            name: "view",
            parse: (item) => item as { say: string },
            async *open(run) {
              for await (const item of run.uplink) yield { echo: item.say }
            },
          }),
        ],
      },
      status: {
        read: () => status,
        subscribe(listener) {
          statusListeners.add(listener)
          return () => statusListeners.delete(listener)
        },
      },
    }),
  )
  platform.hub.registerConnector(
    defineConnector({
      id: "notes",
      name: { en: "Notes" },
      description: { en: "Notes" },
      icon: { kind: "builtin", name: "note" },
      tools: [look],
    }),
  )
  const screen = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "screen" } },
    scope: { kind: "target", target: bot },
    base: { accounts: [], settings: {}, permissions: {} },
  })
  const notes = await platform.hub.entries.add({
    source: { id: "catalog", input: { connector: "notes" } },
    scope: { kind: "global" },
    base: { accounts: [], settings: {}, permissions: {} },
    initially: { bot: false },
  })
  if (!screen.ok || !notes.ok) throw new Error("could not add the entries")
  const panels = createBotConnectorPanels({
    hub: platform.hub,
    exists: (botId) => botId === "b1",
  })
  return { platform, panels, setStatus, screenId: screen.entry.id }
}

describe("the panels of a bot's connectors", () => {
  it("lists the ready panels with their status and names every connector the bot sees", async () => {
    const { platform, panels, screenId } = await setup()
    try {
      expect(panels.snapshot("b1")).toEqual({
        botId: "b1",
        connectors: [
          { id: "screen", name: { en: "Screen", ja: "画面" } },
          { id: "notes", name: { en: "Notes" } },
        ],
        panels: [
          {
            entryId: screenId,
            connector: "screen",
            title: { en: "Desktop", ja: "デスクトップ" },
            icon: { kind: "builtin", name: "desktop" },
            presentation: "popover",
            streams: ["view"],
            status: { text: { en: "Idle" }, tone: "neutral" },
          },
        ],
      })
    } finally {
      await platform.dispose()
    }
  })

  it("tells its listeners when a person needs to act or operates the connector", async () => {
    const { platform, panels, setStatus } = await setup()
    try {
      let told = 0
      const off = panels.subscribe("b1", () => {
        told += 1
      })
      setStatus({
        text: { en: "Waiting" },
        tone: "warning",
        request: { id: "r1", reason: "Sign in, please", since: 5 },
        operatedBy: "person",
      })
      expect(told).toBeGreaterThan(0)
      expect(panels.snapshot("b1").panels[0]?.status).toEqual({
        text: { en: "Waiting" },
        tone: "warning",
        request: { id: "r1", reason: "Sign in, please", since: 5 },
        operatedBy: "person",
      })
      off()
    } finally {
      await platform.dispose()
    }
  })

  it("opens a panel's stream for the owner only, through the platform", async () => {
    const { platform, panels, screenId } = await setup()
    try {
      const open = (caller: { readonly kind: string } | undefined, botId = "b1") =>
        panels.open({
          caller,
          botId,
          entryId: screenId,
          stream: "view",
          uplink: uplinkOf([{ say: "hi" }]),
          signal: new AbortController().signal,
        })
      const items: ConnectorJson[] = []
      for await (const item of open(OWNER)) items.push(item)
      expect(items).toEqual([{ echo: "hi" }])
      await expect(open({ kind: "peer" })[Symbol.asyncIterator]().next()).rejects.toThrow(
        "only the owner of the DSH Host may open a connector's stream",
      )
      await expect(open(OWNER, "gone")[Symbol.asyncIterator]().next()).rejects.toThrow(
        'bot "gone" does not exist',
      )
    } finally {
      await platform.dispose()
    }
  })

  it("refuses a bot that does not exist", async () => {
    const { platform, panels } = await setup()
    try {
      expect(() => panels.snapshot("gone")).toThrow('bot "gone" does not exist')
    } finally {
      await platform.dispose()
    }
  })
})
