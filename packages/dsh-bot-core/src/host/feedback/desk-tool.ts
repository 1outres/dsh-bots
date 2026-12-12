import type { Agent } from "@deepseek-ai/dsh-agent"
import {
  defineTool,
  ToolContextUnavailableError,
  type ToolDefinition,
} from "@deepseek-ai/dsh-tools"
import { FEEDBACK_KINDS } from "../../shared/feedback"
import type { FeedbackDesk } from "./desk"
import {
  FEEDBACK_DESK_ACTIONS,
  FEEDBACK_DESK_DESCRIPTION,
  FEEDBACK_DESK_LIST_STATUSES,
  FEEDBACK_DESK_PARAMETERS,
  FEEDBACK_DESK_TOOL,
} from "./desk-texts"

export interface FeedbackDeskTools {
  register(definition: ToolDefinition, available: (agent: Agent) => boolean): () => void
}

const OUTPUT = {
  schema: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", required: true } },
  },
  render: (_args: unknown, value: { text: string }) => [
    { type: "text" as const, text: value.text },
  ],
} as const

export function feedbackDeskDefinition(desk: FeedbackDesk): ToolDefinition {
  return defineTool({
    name: FEEDBACK_DESK_TOOL,
    description: FEEDBACK_DESK_DESCRIPTION,
    parameters: {
      action: {
        type: "string",
        enum: [...FEEDBACK_DESK_ACTIONS],
        required: true,
        description: FEEDBACK_DESK_PARAMETERS.action,
      },
      id: { type: "string", description: FEEDBACK_DESK_PARAMETERS.id },
      status: {
        type: "string",
        enum: [...FEEDBACK_DESK_LIST_STATUSES],
        description: FEEDBACK_DESK_PARAMETERS.status,
      },
      bot: { type: "string", description: FEEDBACK_DESK_PARAMETERS.bot },
      kind: {
        type: "string",
        enum: [...FEEDBACK_KINDS],
        description: FEEDBACK_DESK_PARAMETERS.kind,
      },
    },
    output: OUTPUT,
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError(`${FEEDBACK_DESK_TOOL} requires the calling Agent`)
      }
      return desk.call({ sessionId: exec.agent.id, args })
    },
  })
}

export function registerFeedbackDesk(tools: FeedbackDeskTools, desk: FeedbackDesk): () => void {
  return tools.register(feedbackDeskDefinition(desk), (agent) => desk.available(agent.id))
}
