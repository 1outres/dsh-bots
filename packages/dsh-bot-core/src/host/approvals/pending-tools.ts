import type {
  Disposer,
  SurfaceCall,
  SurfaceTool,
  ToolJsonSchema,
  ToolOutcome,
} from "@loutres/dsh-connectors/contract"
import type { ConnectorBroker } from "./broker"
import type { ConnectorLedger } from "./ledger"

export const PENDING_LIST_TOOL = "connector_pending_list"
export const PENDING_CANCEL_TOOL = "connector_pending_cancel"

const LIST_SCHEMA: ToolJsonSchema = { type: "object", properties: {} }

const CANCEL_SCHEMA: ToolJsonSchema = {
  type: "object",
  properties: {
    action_id: {
      type: "string",
      description: "The action id from the awaiting-approval result or connector_pending_list.",
    },
  },
  required: ["action_id"],
}

const PENDING_TOOLS: readonly SurfaceTool[] = [
  {
    name: PENDING_LIST_TOOL,
    entry: "bot-core",
    description:
      "List your connector calls that are awaiting the user's approval or running, with their action ids.",
    inputSchema: LIST_SCHEMA,
    readOnly: true,
    mayAsk: false,
  },
  {
    name: PENDING_CANCEL_TOOL,
    entry: "bot-core",
    description:
      "Cancel one of your connector calls that is still awaiting approval, e.g. when the user no longer wants it. It will never run.",
    inputSchema: CANCEL_SCHEMA,
    readOnly: false,
    mayAsk: false,
  },
]

export interface PendingToolsProviderDeps {
  readonly broker: Pick<ConnectorBroker, "pending" | "cancel">
  readonly ledger: Pick<ConnectorLedger, "subscribe">
}

export interface PendingToolsProvider {
  tools(botId: string, sessionClass?: string): readonly SurfaceTool[]
  call(botId: string, call: SurfaceCall): Promise<ToolOutcome>
  subscribe(botId: string, listener: () => void): Disposer
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createPendingToolsProvider(deps: PendingToolsProviderDeps): PendingToolsProvider {
  return {
    tools(_botId, sessionClass) {
      if (sessionClass !== undefined && sessionClass !== "main") return []
      return PENDING_TOOLS
    },
    async call(botId, call) {
      switch (call.toolName) {
        case PENDING_LIST_TOOL: {
          const reply = deps.broker.pending(botId)
          return { kind: "result", result: { text: reply.text, data: reply.data } }
        }
        case PENDING_CANCEL_TOOL: {
          const args = call.args
          const actionId =
            typeof args === "object" && args !== null && !Array.isArray(args)
              ? (args as { readonly action_id?: unknown }).action_id
              : undefined
          if (typeof actionId !== "string") {
            return { kind: "refused", reason: "action_id must be an action id" }
          }
          try {
            const reply = await deps.broker.cancel(botId, actionId)
            return { kind: "result", result: { text: reply.text, data: reply.data } }
          } catch (error) {
            return { kind: "refused", reason: messageOf(error) }
          }
        }
        default:
          return { kind: "refused", reason: `${call.toolName} is not a pending connector tool` }
      }
    },
    subscribe(botId, listener) {
      return deps.ledger.subscribe((change) => {
        if (change.botId === botId) listener()
      })
    },
  }
}
