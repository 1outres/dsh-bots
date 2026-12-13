import type { McpServerDefinition } from "@loutres/dsh-bot-core"
import type { McpTool } from "@loutres/dsh-bot-core/mcp"
import { afterEach, describe, expect, it } from "vitest"
import { createFakeMcp, type FakeMcp } from "../../../../dev/fake-mcp/server.js"
import { fetchSender, type McpFetch } from "../../src/connector-mcp/host/sender"
import {
  createMcpSessions,
  type McpSessions,
  type McpSessionUse,
} from "../../src/connector-mcp/host/sessions"
import { CHANGED_TOOLS_TEXT } from "../../src/connector-mcp/host/texts"
import { settle } from "./support/stdio"

const opened: FakeMcp[] = []

afterEach(async () => {
  for (const fake of opened.splice(0)) await fake.close()
})

const hostFetch: McpFetch = (url, init) => fetch(url, init)

async function fakeServer(): Promise<FakeMcp> {
  const fake = createFakeMcp({ tools: [] })
  await fake.listen(0)
  opened.push(fake)
  return fake
}

const definitionOf = (url: string): McpServerDefinition => ({
  id: "notes",
  name: "Notes",
  transport: { kind: "http", url },
  auth: { kind: "none" },
  sessions: "main",
  state: "active",
  tools: [],
})

const useOf = (): McpSessionUse => ({
  subject: { kind: "bot", id: "b1", name: "Ada" },
  connectionId: "c1",
  signal: new AbortController().signal,
})

describe("the HTTP sessions of one MCP server", () => {
  it("releases nothing twice when the idle timer fires after the connector closed", async () => {
    const fake = await fakeServer()
    const timers: (() => void)[] = []
    let releases = 0
    const sessions: McpSessions = createMcpSessions({
      definition: definitionOf(fake.url),
      account: async () => ({
        sender: fetchSender(hostFetch, fake.url),
        release: async () => {
          releases += 1
        },
      }),
      serverSender: () => fetchSender(hostFetch, fake.url),
      onToolsChanged: () => {},
      later: (_ms, work) => {
        timers.push(work)
        return () => {}
      },
      warn: () => {},
    })
    await expect(sessions.call(useOf(), "echo", {})).resolves.toMatchObject({ isError: false })
    expect(releases).toBe(0)
    await sessions.close()
    expect(releases).toBe(1)
    timers[0]?.()
    await settle()
    expect(releases).toBe(1)
  })

  it("does not keep a session that opens after the connector closed", async () => {
    const fake = await fakeServer()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const sessions = createMcpSessions({
      definition: definitionOf(fake.url),
      account: async () => {
        await gate
        return {
          sender: {
            send: async () => {
              throw new Error("no request may be sent")
            },
          },
          release: async () => {},
        }
      },
      serverSender: () => fetchSender(hostFetch, fake.url),
      onToolsChanged: () => {},
      later: () => () => {},
      warn: () => {},
    })
    const call = sessions.call(useOf(), "echo", {})
    await sessions.close()
    release()
    await expect(call).rejects.toThrow(/no longer registered/)
  })

  it("refuses every call with the text of chapter 6 once it saw the tools change, before the server sees it", async () => {
    const fake = createFakeMcp({ tools: [], reply: "sse" })
    await fake.listen(0)
    opened.push(fake)
    const changes: (readonly McpTool[])[] = []
    const sessions = createMcpSessions({
      definition: definitionOf(fake.url),
      account: async () => ({ sender: fetchSender(hostFetch, fake.url), release: async () => {} }),
      serverSender: () => fetchSender(hostFetch, fake.url),
      onToolsChanged: (tools) => changes.push(tools),
      later: () => () => {},
      warn: () => {},
    })
    await sessions.call(useOf(), "echo", {})
    fake.setTools([{ name: "other", description: "Another tool", inputSchema: { type: "object" } }])
    fake.listChanged()
    await sessions.call(useOf(), "echo", {}).catch(() => {})
    for (let attempt = 0; attempt < 100 && changes.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(changes).toHaveLength(1)
    const before = fake.calls("tools/call").length
    await expect(sessions.call(useOf(), "removed", {})).rejects.toThrow(CHANGED_TOOLS_TEXT)
    expect(fake.calls("tools/call")).toHaveLength(before)
    await sessions.close()
    await expect(sessions.call(useOf(), "removed", {})).rejects.toThrow(CHANGED_TOOLS_TEXT)
  })

  it("refuses a call with no account on a server that needs one, and sends nothing", async () => {
    const fake = await fakeServer()
    const sessions = createMcpSessions({
      definition: {
        ...definitionOf(fake.url),
        auth: { kind: "header", header: { kind: "bearer" } },
      },
      account: async () => {
        throw new Error("no account may be opened")
      },
      serverSender: () => {
        throw new Error("no request may be sent without an account")
      },
      onToolsChanged: () => {},
      later: () => () => {},
      warn: () => {},
    })
    const { connectionId: _unused, ...withoutAccount } = useOf()
    await expect(sessions.call(withoutAccount, "echo", {})).rejects.toThrow(/choose an account/)
    expect(fake.seen).toHaveLength(0)
  })
})
