import { KEYS, TYPED_TEXT_LIMITS } from "../device/contract"
import { type AndroidToolDefinition, type AndroidToolDeps, androidTool } from "./define"
import { sendInput } from "./touch"

const MAX_KEYS = 32

export function keyboardTools(deps: AndroidToolDeps): AndroidToolDefinition[] {
  return [
    androidTool(
      {
        name: "type",
        description: `Type text into the focused field of Android (tap the field first). At most ${TYPED_TEXT_LIMITS.characters} characters of printable ASCII and ${TYPED_TEXT_LIMITS.lineBreaks} line breaks (Enter), slowly: up to a second per character. The field is read before and after, so success means that it holds the text; text_unconfirmed means that characters may be missing. Without a focused text field nothing is typed (no_text_field). Not supported: other text, such as Japanese (unsupported_text). Never type a password you were not given in this conversation.`,
        parameters: { text: { type: "string", required: true } },
        title: "Type on the bot's Android?",
        async run(args, run) {
          if (args.text.length === 0 || args.text.length > TYPED_TEXT_LIMITS.characters) {
            throw new Error(`text must have 1 to ${TYPED_TEXT_LIMITS.characters} characters`)
          }
          if (args.text.split("\n").length - 1 > TYPED_TEXT_LIMITS.lineBreaks) {
            throw new Error(
              `text must have at most ${TYPED_TEXT_LIMITS.lineBreaks} line breaks; type it in parts`,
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
