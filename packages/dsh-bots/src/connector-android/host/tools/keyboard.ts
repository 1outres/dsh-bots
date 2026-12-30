import { KEYS } from "../device/contract"
import { type AndroidToolDefinition, type AndroidToolDeps, androidTool } from "./define"
import { sendInput } from "./touch"

const MAX_TYPE = 4_000
const MAX_KEYS = 32
const MAX_LINE_BREAKS = 50

export function keyboardTools(deps: AndroidToolDeps): AndroidToolDefinition[] {
  return [
    androidTool(
      {
        name: "type",
        description: `Type text into the focused field of Android (tap the field first). Only printable ASCII and at most ${MAX_LINE_BREAKS} line breaks (Enter): other text, such as Japanese, fails with unsupported_text and nothing is typed. Never type a password you were not given in this conversation.`,
        parameters: { text: { type: "string", required: true } },
        title: "Type on the bot's Android?",
        async run(args, run) {
          if (args.text.length === 0 || args.text.length > MAX_TYPE) {
            throw new Error(`text must have 1 to ${MAX_TYPE} characters`)
          }
          if (args.text.split("\n").length - 1 > MAX_LINE_BREAKS) {
            throw new Error(
              `text must have at most ${MAX_LINE_BREAKS} line breaks; type it in parts`,
            )
          }
          return sendInput(run.attachment.device, { kind: "type", text: args.text }, run.signal)
        },
      },
      deps,
    ),
    androidTool(
      {
        name: "key",
        description: `Press Android's keys in order, 1 to ${MAX_KEYS} of them, like ["back"] or ["home"]. wake turns the screen on.`,
        parameters: {
          keys: { type: "array", items: { type: "string", enum: KEYS }, required: true },
        },
        title: "Press keys on the bot's Android?",
        async run(args, run) {
          if (args.keys.length === 0 || args.keys.length > MAX_KEYS) {
            throw new Error(`keys must list 1 to ${MAX_KEYS} keys`)
          }
          return sendInput(run.attachment.device, { kind: "key", keys: args.keys }, run.signal)
        },
      },
      deps,
    ),
  ]
}
