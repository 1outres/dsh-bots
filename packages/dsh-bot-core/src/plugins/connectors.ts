import { isDeepStrictEqual } from "node:util"
import type { Context } from "@deepseek-ai/cordis"
import {
  type JsonSchemaNode,
  ToolContextUnavailableError,
  type ToolDefinition,
} from "@deepseek-ai/dsh-tools"
import z from "@deepseek-ai/schemastery"
import { botAgentTools } from "../agent-tools"
import { BOT_SERVICE, type Bot, botOf } from "../contract"
import {
  CALL_CONNECTOR_TOOL,
  type CallConnectorTool,
  CONNECTOR_TOOLS_AVAILABLE,
  type ConnectorToolDescription,
  type ConnectorToolsAvailable,
  WATCH_CONNECTOR_TOOLS,
  type WatchConnectorTools,
} from "../internal"

export interface Config {
  botId: string
  token: string
}

type ToolOutput = ToolDefinition["output"]
type ContentBlocks = ReturnType<ToolOutput["render"]>

const OUTPUT_SCHEMA: JsonSchemaNode = {
  type: "object",
  additionalProperties: false,
  required: ["text"],
  properties: {
    text: { type: "string" },
    data: {},
    images: { type: "array", items: {} },
    actionId: { type: "string" },
  },
}

const render = (_args: unknown, value: unknown): ContentBlocks => {
  const { text, images } = value as { text: string; images?: readonly object[] }
  return [
    { type: "text", text },
    ...(images ?? []).map((attachment) => ({ type: "image", attachment })),
  ] as ContentBlocks
}

export const CONNECTOR_TOOL_OUTPUT: ToolOutput = {
  schema: OUTPUT_SCHEMA,
  render,
  presentationMeta(_args, value): Record<string, string> {
    const actionId = (value as { actionId?: unknown }).actionId
    return typeof actionId === "string" ? { actionId } : {}
  },
}

interface DescribedTool {
  readonly description: ConnectorToolDescription
  readonly definition: ToolDefinition
}

const sameDescription = (left: ConnectorToolDescription, right: ConnectorToolDescription) =>
  left === right ||
  (left.name === right.name &&
    left.description === right.description &&
    isDeepStrictEqual(left.parameters, right.parameters))

const methodOf = <T>(bot: Bot, key: symbol): T => {
  const method: unknown = Reflect.get(bot, key)
  if (typeof method !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot serve a bot's connector tools`)
  }
  return (method as (...args: never[]) => unknown).bind(bot) as T
}

export default class BotConnectorTools {
  static inject = [BOT_SERVICE, "tools", "agents"]
  static Config: z<Config> = z.object({
    botId: z.string().required().description("The bot whose preset holds this row."),
    token: z.string().required().description("Token of the preset revision holding this row."),
  }) as z<Config>

  constructor(ctx: Context, config: Config) {
    const bot = botOf(ctx)
    const watch = methodOf<WatchConnectorTools>(bot, WATCH_CONNECTOR_TOOLS)
    const available = methodOf<ConnectorToolsAvailable>(bot, CONNECTOR_TOOLS_AVAILABLE)
    const call = methodOf<CallConnectorTool>(bot, CALL_CONNECTOR_TOOL)
    const definitionOf = (description: ConnectorToolDescription): ToolDefinition => {
      return {
        name: description.name,
        description: description.description,
        parameters: description.parameters as Record<string, unknown>,
        output: CONNECTOR_TOOL_OUTPUT,
        async execute(args, exec) {
          if (exec.agent === undefined) {
            throw new ToolContextUnavailableError(`${description.name} requires the calling Agent`)
          }
          const response = await call(
            config.botId,
            config.token,
            { agentId: exec.agent.id, name: description.name, args },
            exec.signal,
          )
          return {
            text: response.text,
            ...(response.data === undefined ? {} : { data: response.data }),
            ...(response.images === undefined || response.images.length === 0
              ? {}
              : { images: response.images }),
            ...(response.actionId === undefined ? {} : { actionId: response.actionId }),
          }
        },
      }
    }
    ctx.effect(() => {
      const { tools, dispose } = botAgentTools(ctx, config.botId, config.token, ["registry"])
      const group = tools.registerGroup([], (agent) =>
        available(config.botId, config.token, agent.id),
      )
      let described = new Map<string, DescribedTool>()
      const describedTool = (description: ConnectorToolDescription): DescribedTool => {
        const known = described.get(description.name)
        return known !== undefined && sameDescription(known.description, description)
          ? known
          : { description, definition: definitionOf(description) }
      }
      const off = watch(config.botId, config.token, (descriptions) => {
        const next = descriptions.map(describedTool)
        group.replace(next.map(({ definition }) => definition))
        described = new Map(next.map((tool) => [tool.description.name, tool]))
      })
      return () => {
        off()
        group.dispose()
        dispose()
      }
    }, `bot-core: connector tools of bot "${config.botId}"`)
  }
}
