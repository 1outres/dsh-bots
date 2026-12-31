import { KEYS, TYPED_TEXT_LIMITS } from "../contract"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"
import { sendInput } from "./touch"

const MAX_KEYS = 32

export function keyboardTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  return [
    deviceTool(
      {
        name: "type",
        kind: "operate",
        description: `Type text into the focused field of ${wording.name} (tap the field first), where the caret is: any language and emoji, at most ${TYPED_TEXT_LIMITS.characters} characters and ${TYPED_TEXT_LIMITS.lineBreaks} line breaks. A line break is Enter in a field of one line. The field is read afterwards, so success means that it holds the text; after text_unconfirmed look at the field before anything else. replace: true replaces all that the field holds; a password field that is not empty needs it (password_not_empty). Nothing is typed without a focused text field, as in most games and terminals (no_text_field), or in some editors of web pages (unsupported_field). Other rich editors of web pages end with text_unconfirmed: the page does not know of the text, and formatting that was there is lost, so do not type into them. Never type a password you were not given in this conversation.`,
        parameters: {
          text: { type: "string", required: true },
          replace: { type: "boolean", description: "Replace all that the field holds." },
        },
        title: `Type on ${wording.owned}?`,
        async run(args, run) {
          if (args.text.length === 0 || args.text.length > TYPED_TEXT_LIMITS.characters) {
            throw new Error(`text must have 1 to ${TYPED_TEXT_LIMITS.characters} characters`)
          }
          if (args.text.split("\n").length - 1 > TYPED_TEXT_LIMITS.lineBreaks) {
            throw new Error(
              `text must have at most ${TYPED_TEXT_LIMITS.lineBreaks} line breaks; type it in parts`,
            )
          }
          return sendInput(
            run.attachment.device,
            { kind: "type", text: args.text, replace: args.replace ?? false },
            run.signal,
          )
        },
      },
      deps,
    ),
    deviceTool(
      {
        name: "key",
        kind: "operate",
        description: `Press ${wording.name}'s keys in order, 1 to ${MAX_KEYS} of them, like ["back"] or ["home"]. wake turns the screen on.`,
        parameters: {
          keys: { type: "array", items: { type: "string", enum: KEYS }, required: true },
        },
        title: `Press keys on ${wording.owned}?`,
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
