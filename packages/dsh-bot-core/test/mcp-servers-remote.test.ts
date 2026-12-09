import { Context } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { createMcpServersProvider } from "../src/host/mcp-servers"
import { BotMcpServersRemoteService } from "../src/host/remote"
import type {
  McpServersBackend,
  McpServersSnapshot,
  McpServerView,
} from "../src/shared/mcp-servers"
import { NO_MCP_SERVERS_PROBLEM } from "../src/shared/mcp-servers"

const owner = { kind: "owner" }
const guest = { kind: "share" }

const editor = (): McpServerView => ({
  id: "notes",
  name: "Notes",
  transport: { kind: "http", url: "https://mcp.example.com/mcp" },
  auth: { kind: "none" },
  sessions: "main",
  tools: [],
  state: "draft",
})

function fakeBackend(): McpServersBackend & { notify(): void } {
  const listeners = new Set<() => void>()
  const calls: string[] = []
  return {
    snapshot(): McpServersSnapshot {
      return {
        available: true,
        servers: [
          {
            id: "notes",
            name: "Notes",
            transport: { kind: "http", url: "https://mcp.example.com/mcp" },
            auth: { kind: "none" },
            sessions: "main",
            tools: [],
            state: "draft",
          },
        ],
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    notify() {
      for (const listener of [...listeners]) listener()
    },
    async create(input) {
      calls.push("create")
      expect(input).toMatchObject({ id: "notes" })
      return editor()
    },
    async update(id, change) {
      calls.push(`update ${String(id)} ${JSON.stringify(change)}`)
      return editor()
    },
    async deleteServer(id) {
      calls.push(`deleteServer ${String(id)}`)
      return { available: true, servers: [] }
    },
    async discover(id) {
      calls.push(`discover ${String(id)}`)
      return editor()
    },
    async registerClient(id, origin) {
      calls.push(`registerClient ${String(id)} ${String(origin)}`)
      return editor()
    },
    async loadTools(id, source) {
      calls.push(`load ${String(id)} ${JSON.stringify(source)}`)
      return editor()
    },
    async pin(id, permissions) {
      calls.push(`pin ${String(id)} ${JSON.stringify(permissions)}`)
      return editor()
    },
    async setDefaultPermission(id, tool, permission) {
      calls.push(`default ${String(id)} ${String(tool)} ${String(permission)}`)
      return editor()
    },
  }
}

function serviceWith(
  provider: ReturnType<typeof createMcpServersProvider>,
  principal: () => unknown,
) {
  const ctx = new Context()
  const caller = ctx.extend({
    get invocation() {
      return { peer: { principal: principal() } }
    },
  })
  return new BotMcpServersRemoteService(caller, { provider })
}

function providerOf(backend: McpServersBackend) {
  const provider = createMcpServersProvider(() => {})
  provider.register(backend)
  return provider
}

describe("the MCP servers Remote", () => {
  it("passes the owner's calls to the backend", async () => {
    const backend = fakeBackend()
    const service = serviceWith(providerOf(backend), () => owner)
    await expect(
      service.create({
        id: "notes",
        name: "Notes",
        transport: { kind: "http", url: "https://mcp.example.com/mcp" },
        auth: { kind: "none" },
        sessions: "main",
      }),
    ).resolves.toMatchObject({ id: "notes", state: "draft" })
    await service.update("notes", { name: "Another" })
    await service.discover("notes")
    await service.registerClient("notes", "https://dsh.example")
    await service.loadTools("notes", { kind: "account", connectionId: "conn-1" })
    await service.pin("notes", { search: "allow" })
    await service.setDefaultPermission("notes", "search", "ask")
    await service.deleteServer("notes")
  })

  it("refuses every call of a caller who is not the owner", async () => {
    const backend = fakeBackend()
    const service = serviceWith(providerOf(backend), () => guest)
    const refusal = "only the owner of this DSH manages MCP servers"
    await expect(
      service.create({
        id: "notes",
        name: "Notes",
        transport: { kind: "http", url: "https://mcp.example.com/mcp" },
        auth: { kind: "none" },
        sessions: "main",
      }),
    ).rejects.toThrow(refusal)
    await expect(service.update("notes", {})).rejects.toThrow(refusal)
    await expect(service.deleteServer("notes")).rejects.toThrow(refusal)
    await expect(service.discover("notes")).rejects.toThrow(refusal)
    await expect(service.registerClient("notes", "https://dsh.example")).rejects.toThrow(refusal)
    await expect(service.loadTools("notes", { kind: "host" })).rejects.toThrow(refusal)
    await expect(service.pin("notes", {})).rejects.toThrow(refusal)
    await expect(service.setDefaultPermission("notes", "search", "allow")).rejects.toThrow(refusal)
    await expect(service.watch()[Symbol.asyncIterator]().next()).rejects.toThrow(refusal)
  })

  it("streams a snapshot for the owner and stops when the caller aborts", async () => {
    const service = serviceWith(providerOf(fakeBackend()), () => owner)
    const controller = new AbortController()
    const iterator = service.watch(controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value).toMatchObject({ available: true, servers: [{ id: "notes" }] })
    controller.abort()
    expect((await iterator.next()).done).toBe(true)
  })

  it("says that MCP servers are not available when no plugin provides them", async () => {
    const service = serviceWith(
      createMcpServersProvider(() => {}),
      () => owner,
    )
    const controller = new AbortController()
    const iterator = service.watch(controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value).toEqual({ available: false, servers: [] })
    controller.abort()
    await iterator.next()
    await expect(
      service.create({
        id: "notes",
        name: "Notes",
        transport: { kind: "http", url: "https://mcp.example.com/mcp" },
        auth: { kind: "none" },
        sessions: "main",
      }),
    ).rejects.toThrow(NO_MCP_SERVERS_PROBLEM)
  })
})

describe("the MCP servers provider", () => {
  it("takes one backend at a time and tells its listeners when it changes", () => {
    const provider = createMcpServersProvider(() => {})
    let changes = 0
    provider.subscribe(() => {
      changes += 1
    })
    const backend = fakeBackend()
    const stop = provider.register(backend)
    expect(provider.current()).toBe(backend)
    expect(() => provider.register(fakeBackend())).toThrow(/already provided/)
    stop()
    expect(provider.current()).toBeUndefined()
    expect(changes).toBe(2)
  })

  it("forwards the changes of its backend while it is registered", () => {
    const provider = createMcpServersProvider(() => {})
    const backend = fakeBackend()
    const stop = provider.register(backend)
    let changes = 0
    provider.subscribe(() => {
      changes += 1
    })
    backend.notify()
    expect(changes).toBe(1)
    stop()
    backend.notify()
    expect(changes).toBe(2)
  })
})
