import { KEYS, TYPED_TEXT_LIMITS, TYPING_WAYS } from "../contract"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"
import { sendInput } from "./touch"

const MAX_KEYS = 32
const KEYABLE = /^[ -~\n]*$/
const { characters, lineBreaks, keyed } = TYPED_TEXT_LIMITS

function checkSize(text: string, most: number): void {
  if (text.length === 0 || text.length > most) {
    throw new Error(`text must have 1 to ${most} characters`)
  }
  if (text.split("\n").length - 1 > lineBreaks) {
    throw new Error(`text must have at most ${lineBreaks} line breaks; type it in parts`)
  }
}

function checkKeyed(text: string, replace: boolean): void {
  if (!KEYABLE.test(text) || text.length > keyed || replace) {
    throw new Error(
      `how: "keys" sends at most ${keyed} characters of ASCII and line breaks, and cannot replace`,
    )
  }
  checkSize(text, keyed)
}

export function keyboardTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  return [
    deviceTool(
      {
        name: "type",
        kind: "operate",
        description: `Type text into the focused field of ${wording.name} (tap the field first), where the caret is: any language and emoji, at most ${characters} characters and ${lineBreaks} line breaks. A line break is Enter in a field of one line. The field is read afterwards, so success means that it holds the text; after text_unconfirmed look at the field before anything else. Editors of web pages get the text by way of the clipboard, which holds its earlier content again afterwards; they may arrange spaces or line breaks in another way, and the result then says so; some of them end with text_unconfirmed although the text is there, so look at a screenshot before typing again. replace: true replaces all that the field holds; a password field that is not empty needs it (password_not_empty). Without a focused text field nothing is typed (no_text_field): for games and terminals that draw their own, use how: "keys", which sends up to ${keyed} characters of ASCII as key presses to whatever has the focus, slowly and without confirming anything. Never type a password you were not given in this conversation.`,
        parameters: {
          text: { type: "string", required: true },
          replace: { type: "boolean", description: "Replace all that the field holds." },
          how: {
            type: "string",
            enum: TYPING_WAYS,
            description: "field (default): into the focused text field. keys: as key presses.",
          },
        },
        title: `Type on ${wording.owned}?`,
        async run(args, run) {
          const how = args.how ?? "field"
          const replace = args.replace ?? false
          if (how === "keys") checkKeyed(args.text, replace)
          else checkSize(args.text, characters)
          return sendInput(
            run.attachment.device,
            { kind: "type", text: args.text, how, replace },
            run.signal,
            wording,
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
          return sendInput(
            run.attachment.device,
            { kind: "key", keys: args.keys },
            run.signal,
            wording,
          )
        },
      },
      deps,
    ),
  ]
}
