import type { Context } from "@deepseek-ai/cordis"
import { defineTool, ToolContextUnavailableError } from "@deepseek-ai/dsh-tools"
import z from "@deepseek-ai/schemastery"
import { botAgentTools } from "../agent-tools"
import { BOT_SERVICE, type Bot, botOf } from "../contract"
import { OVERVIEW_CHARS, PAGE_CHARS } from "../host/paging/pages"
import {
  CALL_SESSION_TOOL,
  type CallSessionTool,
  SESSION_TOOLS_AVAILABLE,
  type SessionToolName,
  type SessionToolsAvailable,
} from "../internal"

export interface Config {
  botId: string
  token: string
}

const ATTACHMENTS = {
  type: "array",
  description:
    "Files of your workspace to send with it (an image is sent as an image), each by its path. If one cannot be read or is too large, nothing is sent.",
  items: {
    type: "object",
    additionalProperties: false,
    properties: { path: { type: "string", required: true } },
  },
} as const

const SESSION_ID = {
  type: "string",
  required: true,
  description: "The managed session (see session_list).",
} as const

const SUBAGENT = {
  type: "string",
  description:
    "A subagent of the session instead of the session itself: its path (such as look or look/deep) or its session id, as session_read lists them.",
} as const

export const SESSION_TOOLS: {
  readonly [Tool in SessionToolName]: {
    readonly description: string
    readonly parameters: Record<string, unknown>
  }
} = {
  session_start: {
    description:
      "Start a session to carry out a task apart from this conversation, and manage it: in your own environment, or in a DSH Workspace your owner granted you (see session_list). Its instruction must stand on its own (the session does not see this conversation). " +
      "It starts working at once; each time its turn ends or it asks a question, a [session] notice reaches you, and you read it with session_read. " +
      "Your owner sees the session in the Web UI and may write in it too. " +
      "The tools only your Main session has (your context lists them) do not work there. " +
      "With fast_mode true, fast mode is turned on for it before its first turn, when your owner allows fast mode for you.",
    parameters: {
      target: {
        type: "string",
        required: true,
        description:
          'Where it runs: "bot" is your own machine and setup; "workspace:<id>" is a Workspace your owner granted you, with the Agent preset and permissions your owner set for it.',
      },
      title: {
        type: "string",
        required: true,
        description: "A short title, shown in the session list.",
      },
      instruction: {
        type: "string",
        required: true,
        description:
          "The task, complete in itself. If you want files back from it (such as screenshots or reports), tell it to present them: you can fetch only the files it presents or attaches.",
      },
      model: {
        type: "string",
        description:
          "One of your delegate models as session_list names it; omit it for your main model (bot) or the Workspace's model (workspace).",
      },
      answerer: {
        type: "string",
        enum: ["main", "owner"],
        description:
          "Who answers the questions it asks: main (you, with session_answer) or owner (your owner, in the Web UI). The default is main for bot and owner for a Workspace. Approvals are always your owner's.",
      },
      fast_mode: {
        type: "boolean",
        description:
          "Turn fast mode on before the session's first turn; omitted or false leaves it off. Needs your owner's permission for fast mode and a model that supports it.",
      },
      attachments: ATTACHMENTS,
    },
  },
  session_fast_mode: {
    description:
      "Turn fast mode on or off for a session you manage. It works from the session's next model call, starts no turn, and works for an archived session too. Turning it off needs no permission or model support; turning it on needs your owner's permission and a model that supports it. A subagent cannot be chosen.",
    parameters: {
      session_id: SESSION_ID,
      enabled: {
        type: "boolean",
        required: true,
        description: "true turns fast mode on; false turns it off.",
      },
    },
  },
  session_send: {
    description:
      "Send a message to a session you manage. mode queue (default) gives it its own turn after the running one; steer adds it to the running turn at its next step. With subagent, it goes to a continuable subagent of that session; a subagent takes only images as attachments.",
    parameters: {
      session_id: SESSION_ID,
      subagent: SUBAGENT,
      message: { type: "string", required: true },
      mode: { type: "string", enum: ["queue", "steer"] },
      attachments: ATTACHMENTS,
    },
  },
  session_read: {
    description:
      "Read a session you manage: whether it is running, idle or waiting for an answer, what its turn does now (step, tools without a result yet), its queue (with the item ids session_queue takes), its figures (model, context use, speed, time), its goal (with the id and revision session_goal takes), its subagents, the files it presented, the questions waiting (with their ids), and its messages after a cursor (the cursor a previous read returned; omit it for the latest ones). " +
      "It also shows whether fast mode is on or off. " +
      "Messages include each tool call's result (tool name, short input, result) and the images and files attached to a message, with the attachment ids session_fetch takes. With subagent, it reads that subagent's messages the same way. " +
      `The final reply of a turn (an assistant message with no tool call) is cut at ${PAGE_CHARS} characters. Every other message, tool result and plan is cut at ${OVERVIEW_CHARS} characters. The cut mark says how to read on: call session_read again with message_id (or interaction_id for a plan) and offset. That shows only that text, ${PAGE_CHARS} characters at a time.`,
    parameters: {
      session_id: SESSION_ID,
      subagent: SUBAGENT,
      after: { type: "string", description: "The cursor of a previous session_read." },
      limit: {
        type: "integer",
        description:
          "At most this many messages of people and the session (tool results do not count), the newest ones; default 10, at most 50.",
      },
      tools: {
        type: "integer",
        description:
          "At most this many tool results among those messages, the newest ones; the others are counted by tool name. Default 5, at most 50; 0 shows none.",
      },
      message_id: {
        type: "string",
        description:
          "Read only this message (the id in [ ] after its speaker), from offset. Give offset too; do not give after or limit.",
      },
      interaction_id: {
        type: "string",
        description:
          "Read only the plan of this waiting plan review, from offset. Give offset too; do not give after or limit.",
      },
      offset: {
        type: "integer",
        description:
          "Where to start in the message or plan, in characters from 0. The cut mark gives the number.",
      },
    },
  },
  session_answer: {
    description:
      "Answer a question or a plan review waiting in a session you manage, when its questions are yours to answer (see session_read for the interaction id and the question ids).",
    parameters: {
      session_id: SESSION_ID,
      interaction_id: { type: "string", required: true },
      answers: {
        type: "array",
        description:
          "For questions: one answer per question, with the chosen option labels and/or a text answer.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string", required: true },
            selected: { type: "array", items: { type: "string" }, required: true },
            custom: { type: "string" },
          },
        },
      },
      approved: {
        type: "boolean",
        description: "For a plan review: approve (true) or reject (false).",
      },
      feedback: { type: "string", description: "For a rejected plan: what to change." },
    },
  },
  session_stop: {
    description:
      "Stop the running turn of a session you manage, or of one of its subagents with subagent. Its messages stay; send it more later if needed.",
    parameters: { session_id: SESSION_ID, subagent: SUBAGENT },
  },
  session_fetch: {
    description:
      "Save a file of a session you manage into your workspace (in .inbox/sessions/<session id>/) and get its path and sha256: an image or a file attached to one of its messages, or a file it presented, by the attachment id session_read shows. Big files are sent in parts, and the copy is checked against the sha256 you get. Then you can look at it or present it. Nothing else of the session's machine can be fetched: for a file the session only saved (such as a screenshot or a report), ask it to present the file, then fetch it by its presented-… id.",
    parameters: {
      session_id: SESSION_ID,
      subagent: SUBAGENT,
      attachment_id: {
        type: "string",
        required: true,
        description: "The attachment id (or presented-… id) session_read shows.",
      },
    },
  },
  session_list: {
    description:
      "List the sessions you manage (started by you or handed over by your owner), with who answers their questions and their state, the Workspaces granted to you, the models session_start can use, and which models can use fast mode.",
    parameters: {},
  },
  session_release: {
    description:
      "Stop managing a session when its work is done. It stays as it is (archive it first with session_archive if it should be put away); your owner can still open it in the Web UI.",
    parameters: { session_id: SESSION_ID },
  },
  session_queue: {
    description:
      "Change a message that waits in the queue of a session you manage, by the item id session_read shows: edit replaces its text (its attachments are dropped), remove takes it out, steer moves it into the running turn. Only the messages you sent can be changed.",
    parameters: {
      session_id: SESSION_ID,
      item_id: { type: "string", required: true },
      action: { type: "string", required: true, enum: ["edit", "remove", "steer"] },
      message: { type: "string", description: "The new text; only with edit." },
    },
  },
  session_continue: {
    description:
      "Continue a session you manage whose last turn stopped on a failure (such as a model error), as the Continue button in the Web UI does. It sends nothing new.",
    parameters: { session_id: SESSION_ID },
  },
  session_archive: {
    description:
      "Archive a session you manage: what it runs stops, and it leaves the session list in the Web UI. You still manage it: you can read and fork it, but it does not run until you bring it back with session_unarchive.",
    parameters: { session_id: SESSION_ID },
  },
  session_unarchive: {
    description: "Bring back a session you archived with session_archive.",
    parameters: { session_id: SESSION_ID },
  },
  session_fork: {
    description:
      "Copy a session you manage into a new session that you manage too, with the same place, model, permissions, answerer and fast mode: up to a message (at_message, a message id session_read shows), or up to its last ended turn. The new session waits for your message (session_send); the first one does not change. If fast mode cannot be turned on for the copy, the copy stays off and the result says why.",
    parameters: {
      session_id: SESSION_ID,
      at_message: {
        type: "string",
        description: "Copy up to and with this message; omit it to copy up to the last ended turn.",
      },
      title: { type: "string", required: true, description: "The new session's title." },
    },
  },
  session_rename: {
    description: "Change the title of a session you manage.",
    parameters: { session_id: SESSION_ID, title: { type: "string", required: true } },
  },
  session_goal: {
    description:
      "Set or change the goal of a Workspace session you manage: with a goal, the session keeps working round after round until the goal is met, blocked or out of rounds. create sets one (objective, and max_rounds if you want a limit); edit, pause, resume, complete and clear change the current one by the goal_id and revision session_read shows. When a goal ends, the [session] notice says so. " +
      'A session of your own (target "bot") cannot mark its goal done by itself, so create, edit and resume work only in a Workspace session; give a session of your own its work with session_send. pause, complete and clear work in every session you manage.',
    parameters: {
      session_id: SESSION_ID,
      action: {
        type: "string",
        required: true,
        enum: ["create", "edit", "pause", "resume", "complete", "clear"],
      },
      objective: { type: "string", description: "What the goal is; for create and edit." },
      max_rounds: {
        type: "integer",
        description: "The most rounds it may take; for create and edit.",
      },
      goal_id: { type: "string", description: "The goal's id; for every action but create." },
      revision: {
        type: "integer",
        description: "The goal's revision as session_read shows it; for every action but create.",
      },
    },
  },
  session_command: {
    description:
      "Run a slash command in a session you manage, as typed in the Web UI, and get how it went. Only /compact is allowed: it shortens the session's history when its context fills up.",
    parameters: {
      session_id: SESSION_ID,
      line: { type: "string", required: true, description: "The command line, such as /compact." },
    },
  },
}

const OUTPUT = {
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      text: { type: "string", required: true },
      data: { type: "json" },
    },
  },
  render: (_args: unknown, value: { text: string }) => [
    { type: "text" as const, text: value.text },
  ],
} as const

const methodOf = <T>(bot: Bot, key: symbol): T => {
  const method: unknown = Reflect.get(bot, key)
  if (typeof method !== "function") {
    throw new Error(`the "${BOT_SERVICE}" service cannot serve a bot's session tools`)
  }
  return (method as (...args: never[]) => unknown).bind(bot) as T
}

export default class BotSessionTools {
  static inject = [BOT_SERVICE, "tools", "agents"]
  static Config: z<Config> = z.object({
    botId: z.string().required().description("The bot whose preset holds this row."),
    token: z.string().required().description("Token of the preset revision holding this row."),
  }) as z<Config>

  constructor(ctx: Context, config: Config) {
    const bot = botOf(ctx)
    const available = methodOf<SessionToolsAvailable>(bot, SESSION_TOOLS_AVAILABLE)
    const call = methodOf<CallSessionTool>(bot, CALL_SESSION_TOOL)
    const offered = (agent: { readonly id: string }) =>
      available(config.botId, config.token, agent.id)
    ctx.effect(() => {
      const { tools, dispose } = botAgentTools(ctx, config.botId, config.token, ["registry"])
      for (const [name, tool] of Object.entries(SESSION_TOOLS) as [
        SessionToolName,
        (typeof SESSION_TOOLS)[SessionToolName],
      ][]) {
        tools.register(
          defineTool({
            name,
            description: tool.description,
            parameters: tool.parameters as never,
            output: OUTPUT,
            async execute(args, exec) {
              if (exec.agent === undefined) {
                throw new ToolContextUnavailableError(`${name} requires the calling Agent`)
              }
              const response = await call(
                config.botId,
                config.token,
                { agentId: exec.agent.id, tool: name, args },
                exec.signal,
              )
              return { text: response.text, data: response.data as never }
            },
          }),
          offered,
        )
      }
      return () => dispose()
    }, `bot-core: session tools of bot "${config.botId}"`)
  }
}
