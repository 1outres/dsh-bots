import type { McpServersFeed, McpServersState } from "../../src/client/mcp-servers/feed"
import type { McpServersSnapshot, McpServerView } from "../../src/shared/mcp-servers"
import { server } from "./mcp-servers"

export const snapshotOf = (servers: McpServerView[], available = true): McpServersSnapshot => ({
  available,
  servers,
})

export const ready = (servers: McpServerView[]): McpServersState => ({
  status: "ready",
  snapshot: snapshotOf(servers),
})

export function fakeFeed(state: McpServersState): McpServersFeed & { calls: string[] } {
  const calls: string[] = []
  const answer = async (call: string) => {
    calls.push(call)
    return server()
  }
  return {
    calls,
    getSnapshot: () => state,
    subscribe: () => () => {},
    create: (draft) => answer(`create ${draft.id}`),
    update: (id, change) => answer(`update ${id} ${JSON.stringify(change)}`),
    deleteServer: async (id) => {
      calls.push(`remove ${id}`)
      return snapshotOf([])
    },
    discover: (id) => answer(`discover ${id}`),
    registerClient: (id, origin) => answer(`register ${id} ${origin}`),
    loadTools: (id, source) => answer(`load ${id} ${JSON.stringify(source)}`),
    pin: (id, permissions) => answer(`pin ${id} ${JSON.stringify(permissions)}`),
    setDefaultPermission: (id, mcpName, permission) =>
      answer(`permission ${id} ${mcpName} ${permission}`),
  }
}
