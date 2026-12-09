import type { BotConnectionsSnapshot, OAuthClientView } from "../../shared/connections"
import {
  type McpProblemTopic,
  type McpServerDefinition,
  type McpServerProblem,
  type McpServerView,
  mcpProviderIdOf,
} from "../../shared/mcp-servers"
import { clientRegisters } from "../connections-view"

export type McpOAuthClientLook =
  | { readonly kind: "loading" }
  | { readonly kind: "missing" }
  | { readonly kind: "registered"; readonly registered: boolean }
  | {
      readonly kind: "configured"
      readonly client: OAuthClientView
      readonly callbackPath: string
    }

export const showsAuthorization = (server: McpServerDefinition): boolean =>
  server.auth.kind === "oauth"

export function problemOf(
  server: McpServerView,
  topic: McpProblemTopic,
): McpServerProblem | undefined {
  return server.problem?.topic === topic ? server.problem : undefined
}

export function oauthClientLookOf(
  snapshot: BotConnectionsSnapshot | undefined,
  server: McpServerDefinition,
): McpOAuthClientLook {
  if (snapshot === undefined) return { kind: "loading" }
  const provider = snapshot.providers.find((item) => item.id === mcpProviderIdOf(server.id))
  if (provider?.method.kind !== "oauth") return { kind: "missing" }
  const { client, callbackPath } = provider.method
  return clientRegisters(client)
    ? { kind: "registered", registered: client.configured }
    : { kind: "configured", client, callbackPath }
}
