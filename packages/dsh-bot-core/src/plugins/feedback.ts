import type { Context } from "@deepseek-ai/cordis"
import { defineTool, ToolContextUnavailableError } from "@deepseek-ai/dsh-tools"
import z from "@deepseek-ai/schemastery"
import { botAgentTools } from "../agent-tools"
import { BOT_SERVICE, type Bot, botOf } from "../contract"
import {
  FEEDBACK_ACTIONS,
  FEEDBACK_TOOL,
  FEEDBACK_TOOL_DESCRIPTION,
  FEEDBACK_TOOL_PARAMETERS,
} from "../host/feedback/texts"
import {
  CALL_FEEDBACK_TOOL,
  type CallFeedbackTool,
  FEEDBACK_TOOL_AVAILABLE,
  type FeedbackToolAvailable,
} from "../internal"
import { FEEDBACK_KINDS } from "../shared/feedback"

export interface Config {
  botId: string
  token: string
}

const methodOf = <T>(bot: Bot, key: symbol): T => {
  const method: unknown = Reflect.get(bot, key)
  if (typeof method !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot take a bot's feedback`)
  }
  return (method as (...args: never[]) => unknown).bind(bot) as T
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

const text = (description: string) => ({ type: "string" as const, description })

const names = (description: string) => ({
  type: "array" as const,
  items: { type: "string" as const },
  description,
})

export default class BotFeedbackTool {
  static inject = [BOT_SERVICE, "tools", "agents"]
  static Config: z<Config> = z.object({
    botId: z.string().required().description("The bot whose preset holds this row."),
    token: z.string().required().description("Token of the preset revision holding this row."),
  }) as z<Config>

  constructor(ctx: Context, config: Config) {
    const bot = botOf(ctx)
    const available = methodOf<FeedbackToolAvailable>(bot, FEEDBACK_TOOL_AVAILABLE)
    const call = methodOf<CallFeedbackTool>(bot, CALL_FEEDBACK_TOOL)
    const { botId, token } = config
    ctx.effect(() => {
      const { tools, dispose } = botAgentTools(ctx, botId, token, ["registry", "feedback"])
      tools.register(
        defineTool({
          name: FEEDBACK_TOOL,
          description: FEEDBACK_TOOL_DESCRIPTION,
          parameters: {
            action: {
              type: "string",
              enum: [...FEEDBACK_ACTIONS],
              required: true,
              description: FEEDBACK_TOOL_PARAMETERS.action,
            },
            id: text(FEEDBACK_TOOL_PARAMETERS.id),
            kind: {
              type: "string",
              enum: [...FEEDBACK_KINDS],
              description: FEEDBACK_TOOL_PARAMETERS.kind,
            },
            title: text(FEEDBACK_TOOL_PARAMETERS.title),
            tried: text(FEEDBACK_TOOL_PARAMETERS.tried),
            happened: text(FEEDBACK_TOOL_PARAMETERS.happened),
            workaround: text(FEEDBACK_TOOL_PARAMETERS.workaround),
            wanted: text(FEEDBACK_TOOL_PARAMETERS.wanted),
            tools: names(FEEDBACK_TOOL_PARAMETERS.tools),
            connectors: names(FEEDBACK_TOOL_PARAMETERS.connectors),
          },
          output: OUTPUT,
          async execute(args, exec) {
            if (exec.agent === undefined) {
              throw new ToolContextUnavailableError(`${FEEDBACK_TOOL} requires the calling Agent`)
            }
            return call(botId, token, { agentId: exec.agent.id, args })
          },
        }),
        (agent) => available(botId, token, agent.id),
      )
      return () => dispose()
    }, `bot-core: ${FEEDBACK_TOOL} of bot "${botId}"`)
  }
}
