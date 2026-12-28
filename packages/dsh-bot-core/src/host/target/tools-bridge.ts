import type { ConnectorJson, SurfaceTool, ToolOutcome } from "@loutres/dsh-connectors/contract"
import type {
  ConnectorToolDescription,
  ConnectorToolRequest,
  ConnectorToolResponse,
} from "../../internal"
import type { SessionCaller } from "../prompt/session-kind"
import type { BotImageCaller } from "./images"
import { sessionClassOf } from "./sessions"
import type { BotTargetSurfaces } from "./surface"

export interface BotToolsBridgeDeps {
  readonly surfaces: BotTargetSurfaces
  readonly caller: (botId: string, token: string, agentId: string) => SessionCaller
  readonly runImages: (sessionId: string, signal: AbortSignal) => BotImageCaller
  readonly shield: <T>(botId: string, tool: string, value: T) => Promise<T>
  readonly pendingActionId: (
    botId: string,
    toolName: string,
    args: ConnectorJson,
  ) => string | undefined
}

export interface BotToolsBridge {
  readonly watchTools: (
    botId: string,
    token: string,
    listener: (tools: readonly ConnectorToolDescription[]) => void,
  ) => () => void
  readonly toolAvailable: (botId: string, token: string, agentId: string, name: string) => boolean
  readonly callTool: (
    botId: string,
    token: string,
    request: ConnectorToolRequest,
    signal: AbortSignal,
  ) => Promise<ConnectorToolResponse>
}

const describe = (tool: SurfaceTool): ConnectorToolDescription => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.inputSchema as object,
})

export function createBotToolsBridge(deps: BotToolsBridgeDeps): BotToolsBridge {
  return {
    watchTools(botId, _token, listener) {
      return deps.surfaces.watch(botId, (tools) => listener(tools.map(describe)))
    },
    toolAvailable(botId, token, agentId, name) {
      const caller = deps.caller(botId, token, agentId)
      if (caller.kind === "refused") return false
      return deps.surfaces
        .tools(botId, sessionClassOf(caller.kind))
        .some((tool) => tool.name === name)
    },
    async callTool(botId, token, request, signal) {
      const caller = deps.caller(botId, token, request.agentId)
      if (caller.kind === "refused") throw new Error(caller.reason)
      const sessionClass = sessionClassOf(caller.kind)
      const tool = deps.surfaces
        .tools(botId, sessionClass)
        .find((candidate) => candidate.name === request.name)
      if (tool === undefined) throw new Error(`${request.name} is not available to this bot now`)
      const images = deps.runImages(caller.sessionId, signal)
      const outcome: ToolOutcome = await deps.surfaces.call(botId, {
        sessionId: caller.sessionId,
        sessionClass,
        toolName: request.name,
        args: request.args as ConnectorJson,
        signal,
        caller: images,
      })
      if (outcome.kind === "refused") throw new Error(outcome.reason)
      if (outcome.kind === "pending") {
        const actionId = deps.pendingActionId(botId, request.name, request.args as ConnectorJson)
        return {
          text: outcome.message,
          data: {
            status: "awaiting-approval",
            ...(actionId === undefined ? {} : { actionId }),
          },
          ...(actionId === undefined ? {} : { actionId }),
        }
      }
      const kept = await deps.shield(botId, request.name, outcome.result)
      const refs =
        kept.images === undefined || kept.images.length === 0 ? undefined : images.refs(kept.images)
      return {
        text: kept.text ?? "",
        data: kept.data ?? null,
        ...(refs === undefined ? {} : { images: refs }),
      }
    },
  }
}
